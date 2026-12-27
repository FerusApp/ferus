"""python -m unittest discover -s packages/python/tests    needs nothing from the internet and costs nothing."""
import base64
import copy
import json
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent / "src"))

from ferus import ChainError, Ferus, FerusError, Wallet  # noqa: E402
from ferus import _solana as sol  # noqa: E402
from ferus._client import micro  # noqa: E402

V = json.loads((HERE / "vectors.json").read_text("utf-8"))
ME = Wallet(bytes.fromhex(V["secret"]))
JOB = {"title": "A list", "task": "Write it.", "checks": [], "worker": V["job"]["worker"], "hires": V["job"]["hires"]}


class Stand:
    """One small server that is Ferus and a Solana node at once. `on` holds what each path answers."""

    def __init__(self) -> None:
        self.on, self.asked, self.sent, self.node = {}, [], [], {}
        stand = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("content-length") or 0))
                body = json.loads(body) if body else None
                if self.path == "/node":
                    out = stand.solana(body["method"], body["params"])
                    return self.answer(200, {"jsonrpc": "2.0", "id": 1, **out})
                stand.asked.append((self.command, self.path, body, self.headers.get("authorization")))
                status, out = stand.on[self.path]
                self.answer(status, out)

            do_GET = do_POST

            def answer(self, status, out):
                self.send_response(status)
                if status == 302:
                    self.send_header("location", out)
                    out = b""
                out = out if isinstance(out, bytes) else json.dumps(out).encode()
                self.send_header("content-length", str(len(out)))
                self.end_headers()
                self.wfile.write(out)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True).start()

    def solana(self, method, params):
        if method in self.node:
            return self.node[method]
        if method == "sendTransaction":
            self.sent.append(params[0])
            return {"result": "the signature"}
        return {
            "getLatestBlockhash": {"result": {"value": {"blockhash": "x", "lastValidBlockHeight": 100}}},
            "getSignatureStatuses": {"result": {"value": [{"err": None, "confirmationStatus": "confirmed"}]}},
            "getMultipleAccounts": {"result": {"value": [{"data": [V["receipts"]["page"], "base64"]}]}},
        }[method]


def pieces(*xs):
    return b"".join(b"data: " + (x if isinstance(x, bytes) else json.dumps(x, ensure_ascii=False).encode()) + b"\n\n" for x in xs)


END = {"paid": "0.0021", "receipt": "rc_1", "model": "glm", "host": "north"}


class Case(unittest.TestCase):
    def setUp(self):
        self.s = Stand()
        self.ferus = Ferus("ferus_test", url=self.s.url + "/", rpc=self.s.url + "/node", program=V["program"], usdc=V["usdc"])

    def tearDown(self):
        self.s.server.shutdown()
        self.s.server.server_close()


class Asking(Case):
    def test_ask_sends_the_ceiling_and_reads_the_answer(self):
        self.s.on["/v1/chat/completions"] = 200, {"choices": [{"message": {"content": "Yes."}}], "ferus": END}
        a = self.ferus.ask("glm", "Is it?", max_price="0.05", search=True, max_tokens=50)
        self.assertEqual(a, ("Yes.", "0.0021", "rc_1", "glm", "north"))
        self.assertEqual(self.s.asked, [("POST", "/v1/chat/completions", {
            "model": "glm", "messages": [{"role": "user", "content": "Is it?"}], "max_tokens": 50, "ferus": {"max_price": "0.05", "search": True},
        }, "Bearer ferus_test")])

    def test_a_ceiling_that_is_no_amount_is_never_sent(self):
        for wrong in ("", "0,05", "1e3", "-1", "0.1234567", 0.05):
            with self.assertRaises(ValueError):
                self.ferus.ask("glm", "Is it?", max_price=wrong)
        self.assertEqual(self.s.asked, [])
        self.assertEqual([micro("0.05"), micro("12"), micro("0.000001")], [50_000, 12_000_000, 1])

    def test_stream(self):
        self.s.on["/v1/chat/completions"] = 200, pieces(
            {"choices": [{"delta": {"role": "assistant"}}]}, {"choices": [{"delta": {"content": "Grüß "}}]},
            {"choices": [{"delta": {"content": "dich."}}]}, {"choices": [], "ferus": END}, b"[DONE]",
        )
        s = self.ferus.stream("glm", "Say hello.")
        self.assertIsNone(s.answer)
        self.assertEqual(list(s), ["Grüß ", "dich."])
        self.assertEqual((s.answer.text, s.answer.paid), ("Grüß dich.", "0.0021"))
        self.assertIs(self.s.asked[0][2]["stream"], True)

    def test_a_stream_that_breaks_off_is_an_error(self):
        self.s.on["/v1/chat/completions"] = 200, pieces({"choices": [{"delta": {"content": "Half"}}]})
        with self.assertRaises(FerusError) as e:
            list(self.ferus.stream("glm", "x"))
        self.assertEqual(e.exception.code, "hosts")
        self.s.on["/v1/chat/completions"] = 200, pieces({"type": "problem", "message": "No host.", "code": "hosts", "status": 503})
        with self.assertRaisesRegex(FerusError, "No host."):
            list(self.ferus.stream("glm", "x"))

    def test_a_refusal_comes_with_its_code(self):
        self.s.on["/v1/limit"] = 402, {"error": {"message": "Your limit is too low.", "code": "money"}}
        with self.assertRaises(FerusError) as e:
            self.ferus.limit()
        self.assertEqual((str(e.exception), e.exception.code, e.exception.status), ("Your limit is too low.", "money", 402))
        self.s.on["/v1/limit"] = 502, b"<html>"
        with self.assertRaisesRegex(FerusError, "Ferus answered 502"):
            self.ferus.limit()

    def test_the_token_does_not_follow_to_another_address(self):
        other = Stand()
        self.s.on["/v1/limit"] = 302, other.url + "/v1/limit"
        other.on["/v1/limit"] = 200, {}
        with self.assertRaises(FerusError):
            self.ferus.limit()
        self.assertEqual(other.asked, [])
        other.server.shutdown()
        other.server.server_close()

    def test_the_rest_goes_to_the_right_place(self):
        self.s.on.update({
            "/v1/models": (200, {"data": [{"id": "glm"}]}), "/v1/ais?find=law%20%26%20tax": (200, {"all": 0, "ais": []}), "/v1/ais/a%2Fb": (200, {"name": "a/b"}),
            "/v1/price": (200, {"price": "0.007"}), "/v1/images/generations": (200, {"data": [{"b64_json": "AAEC"}], "ferus": END}), "/v1/jobs/x/files/a%20b.csv": (200, b"\0\xff"),
        })
        f = self.ferus
        self.assertEqual([f.models(), f.ais("law & tax")["all"], f.ai("a/b")["name"], f.price("glm", "Hi")], [[{"id": "glm"}], 0, "a/b", "0.007"])
        self.assertEqual((f.picture("A fox", max_price="0.1").data, f.job_file("x", "a b.csv")), (b"\0\1\2", b"\0\xff"))


class Receipts(Case):
    def test_every_hash_is_the_same_as_in_the_service(self):
        for r in V["receipts"]["all"]:
            self.assertEqual(sol.receipt_leaf(r["receipt"]), r["leaf"])

    def test_a_receipt_is_checked_against_solana(self):
        batch = V["receipts"]["batch"]
        for r in V["receipts"]["all"]:
            path = "/v1/receipts/" + r["receipt"]["id"]
            good = {"receipt": r["receipt"], "batch": batch, "proof": r["proof"], "root": "what the service says does not count"}
            self.s.on[path] = 200, good
            self.assertIs(self.ferus.check_receipt(r["receipt"]["id"]), True)
            cheaper = copy.deepcopy(good)
            cheaper["receipt"]["paid"] = "1"
            for wrong in (cheaper, {**good, "batch": None}, {**good, "batch": batch + 1}, {**good, "proof": r["proof"][:-1]}):
                self.s.on[path] = 200, wrong
                self.assertIs(self.ferus.check_receipt(r["receipt"]["id"]), False)

    def test_a_receipt_of_something_else_does_not_count(self):
        r = V["receipts"]["all"][0]
        self.s.on["/v1/receipts/rc_3"] = 200, {"receipt": r["receipt"], "batch": V["receipts"]["batch"], "proof": r["proof"]}
        self.assertIs(self.ferus.check_receipt("rc_3"), False)


class Jobs(Case):
    def order(self, **other):
        j = V["job"]
        self.s.on["/v1/jobs"] = 200, {
            "address": "whatever the service says", "transaction": V["good"], "amount": j["most"], "price": j["price"], "deadline": j["deadline"],
            "nonce": j["nonce"], "hash": j["hash"], "program": V["program"], "usdc": V["usdc"], **other,
        }
        return self.ferus.job(JOB, wallet=ME, max_price="1.25", hours=3)

    def test_addresses(self):
        a, w = V["addresses"], V["job"]["worker"]
        self.assertEqual(ME.address, V["wallet"])
        self.assertEqual(sol.token_address(ME.address, V["usdc"]), a["usdc"])
        self.assertEqual(sol.version_address(V["program"], w["ai"], w["version"]), a["version"])
        self.assertEqual(sol.job_address(V["program"], ME.address, 12), a["job"])
        self.assertEqual(sol.roots_page(V["program"], V["receipts"]["batch"]), a["roots"])
        for wrong in ("", "0" * 40, "1" * 31, "z" * 44, None):
            with self.assertRaises(ValueError):
                sol.address_bytes(wrong)

    def test_the_right_job_is_signed_and_sent(self):
        done = self.order()
        self.assertEqual(done, (V["addresses"]["job"], "1.25", "the signature"))
        self.assertEqual(self.s.sent, [V["signed"]], "the same bytes as ferus-sdk signs")
        self.assertEqual(self.s.asked[0][2], {"job": JOB, "max_price": "1.25", "hours": 3})

    def test_a_transaction_that_does_anything_else_is_never_signed(self):
        for what, tx in V["bad"].items():
            with self.subTest(what), self.assertRaises(ValueError):
                self.order(transaction=tx)
        good = base64.b64decode(V["good"])
        for n in range(0, len(good), 7):
            with self.subTest(n), self.assertRaises(ValueError):
                self.order(transaction=base64.b64encode(good[:n]).decode())
        for other in ({"amount": "1250001"}, {"amount": "1250001", "price": "1.250001"}, {"program": V["usdc"]}, {"usdc": V["program"]}):
            with self.subTest(other), self.assertRaises(ValueError):
                self.order(**other)
        self.assertEqual(self.s.sent, [])

    def test_a_job_that_waits_is_paid(self):
        job = V["addresses"]["job"]
        ours = {"program": V["program"], "usdc": V["usdc"]}
        self.s.on[f"/v1/jobs/{job}/pay"] = 200, {"transaction": V["pay"], **ours}
        self.assertEqual(self.ferus.pay_job(job, wallet=ME), "the signature")
        self.s.on[f"/v1/jobs/{job}/pay"] = 200, {"transaction": None, **ours}
        self.assertIsNone(self.ferus.pay_job(job, wallet=ME))
        self.s.on[f"/v1/jobs/{job}/pay"] = 200, {"transaction": V["good"], **ours}
        with self.assertRaises(ValueError):
            self.ferus.pay_job(job, wallet=ME)
        self.s.on[f"/v1/jobs/{ME.address}/pay"] = 200, {"transaction": V["pay"], **ours}
        with self.assertRaises(ValueError):
            self.ferus.pay_job(ME.address, wallet=ME)
        self.assertEqual(len(self.s.sent), 1)

    def test_a_refusal_by_solana_says_which_transaction(self):
        self.s.node["getSignatureStatuses"] = {"result": {"value": [{"err": {"InstructionError": [0, {"Custom": 6}]}}]}}
        with self.assertRaises(ChainError) as e:
            self.order()
        self.assertEqual(e.exception.signature, "the signature")

    def test_wallet_files(self):
        whole = bytes.fromhex(V["secret"]) + sol.address_bytes(V["wallet"])
        self.assertEqual(Wallet(whole).address, V["wallet"])
        self.assertNotIn(V["secret"][:8], repr(ME))
        for wrong in (whole[:-1], whole[:-1] + b"\0", b""):
            with self.assertRaises(ValueError):
                Wallet(wrong)

    def test_waiting_tells_every_step_once(self):
        steps = [{"at": 1, "text": "Started"}, {"at": 2, "text": "Checked"}]
        self.s.on["/v1/jobs/x"] = 200, {"state": "waiting", "steps": steps}
        said = []
        self.assertEqual(self.ferus.wait_for_job("x", said.append)["state"], "waiting")
        self.assertEqual(said, ["Started", "Checked"])


if __name__ == "__main__":
    unittest.main()
