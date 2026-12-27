from __future__ import annotations

import base64
import http.client
import json
import re
import time
import urllib.error
import urllib.request
from collections.abc import Iterator
from typing import Any, Callable, NamedTuple, Optional, Union
from urllib.parse import quote

from . import _solana as sol

#: The Ferus program and USDC on Solana. They stand here so that a check does not have to take the word of the service.
PROGRAM = "6x8wwWgss3XEBwGzCbFeymX19VHGXHqCx8cpE4yg1eK2"
USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
NODE = "https://api.mainnet-beta.solana.com"

Question = Union[str, "list[dict[str, Any]]"]


class FerusError(Exception):
    """Ferus said no. `code` is a short word a program can read, such as money, price or stopped."""

    def __init__(self, message: str, code: str = "unknown", status: int = 0) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


class Answer(NamedTuple):
    text: str
    #: What it really cost, in USDC.
    paid: str
    receipt: str
    model: str
    host: str


class Picture(NamedTuple):
    data: bytes
    paid: str
    receipt: str


class PlacedJob(NamedTuple):
    address: str
    price: str
    signature: str


class _Stay(urllib.request.HTTPRedirectHandler):
    """An access token goes to the address it was given for and is not carried on to another one."""

    def redirect_request(self, *a: Any, **k: Any) -> None:
        return None


_open = urllib.request.build_opener(_Stay).open


def micro(amount: str) -> int:
    """USDC as text into millionths, without ever passing through a float."""
    m = re.fullmatch(r"([0-9]{1,9})(?:\.([0-9]{1,6}))?", amount.strip()) if isinstance(amount, str) else None
    if not m:
        raise ValueError('Write amounts as USDC in text, for example "0.25".')
    return int(m[1]) * 1_000_000 + int((m[2] or "").ljust(6, "0"))


class Stream:
    """The answer piece by piece. When the loop is over, `answer` holds the same as `ask` gives back."""

    def __init__(self, response: Any) -> None:
        self._response = response
        self._pieces = self._read()
        self.answer: Optional[Answer] = None

    def __iter__(self) -> Iterator[str]:
        return self._pieces

    def __next__(self) -> str:
        return next(self._pieces)

    def __enter__(self) -> Stream:
        return self

    def __exit__(self, *_: Any) -> None:
        self.close()

    def close(self) -> None:
        self._response.close()

    def _read(self) -> Iterator[str]:
        text, end = "", None
        with self._response as lines:
            try:
                for line in lines:
                    line = line.strip()
                    if not line.startswith(b"data: ") or line == b"data: [DONE]":
                        continue
                    x = json.loads(line[6:])
                    if x.get("type") == "problem":
                        raise FerusError(x.get("message") or "The answer broke off.", x.get("code") or "unknown", x.get("status") or 500)
                    piece = ((x.get("choices") or [{}])[0].get("delta") or {}).get("content")
                    if piece:
                        text += piece
                        yield piece
                    end = x.get("ferus") or end
            except (OSError, http.client.HTTPException) as e:
                raise FerusError("The connection broke off before the answer was complete.", "connection") from e
        if not end:
            raise FerusError("The answer broke off before its receipt came. receipts() shows whether it was charged.", "hosts", 503)
        self.answer = Answer(text, end["paid"], end["receipt"], end["model"], end["host"])


class Ferus:
    """
    Everything on Ferus with an access token. The token is made in the app, and what it uses is paid from your wallet
    within the limit you approved there.
    """

    def __init__(
        self, token: Optional[str] = None, *, url: str = "https://ferus.app", rpc: str = NODE, program: str = PROGRAM, usdc: str = USDC, timeout: float = 600
    ) -> None:
        self.url = url.rstrip("/")
        self.program = program
        self.usdc = usdc
        self._rpc = sol.Rpc(rpc)
        self._token = token
        self._timeout = timeout

    def _call(self, method: str, path: str, body: Any = None) -> Any:
        headers = {"user-agent": "ferus-python"}
        if self._token:
            headers["authorization"] = f"Bearer {self._token}"
        if body is not None:
            headers["content-type"] = "application/json"
        q = urllib.request.Request(self.url + path, None if body is None else json.dumps(body).encode(), headers, method=method)
        try:
            return _open(q, timeout=self._timeout)
        except urllib.error.HTTPError as e:
            with e:
                try:
                    said = json.loads(e.read())["error"]
                    message, code = said["message"], said.get("code", "unknown")
                except (ValueError, KeyError, TypeError, OSError, http.client.HTTPException):
                    message, code = f"Ferus answered {e.code}.", "unknown"
            raise FerusError(message, code, e.code) from None
        except (OSError, http.client.HTTPException) as e:
            raise FerusError(f"Ferus could not be reached: {e}", "connection") from e

    def _read(self, method: str, path: str, body: Any = None) -> bytes:
        with self._call(method, path, body) as r:
            try:
                return r.read()
            except (OSError, http.client.HTTPException) as e:
                raise FerusError("The connection broke off before the answer was complete.", "connection") from e

    def _json(self, method: str, path: str, body: Any = None) -> Any:
        return json.loads(self._read(method, path, body))

    @staticmethod
    def _body(ai: str, question: Question, max_price: Optional[str], search: bool, allow_service: bool, max_tokens: Optional[int]) -> dict[str, Any]:
        own: dict[str, Any] = {}
        if max_price is not None:
            micro(max_price)
            own["max_price"] = max_price
        if search:
            own["search"] = True
        if allow_service:
            own["allow_service"] = True
        body: dict[str, Any] = {"model": ai, "messages": [{"role": "user", "content": question}] if isinstance(question, str) else question, "ferus": own}
        if max_tokens:
            body["max_tokens"] = max_tokens
        return body

    # ---- Finding and asking
    def models(self) -> list[dict[str, Any]]:
        """The open models, each with its price."""
        return self._json("GET", "/v1/models")["data"]

    def ais(self, find: str = "") -> dict[str, Any]:
        """The store: `all` is how many there are, `ais` the ones that fit."""
        return self._json("GET", f"/v1/ais?find={quote(find, safe='')}")

    def ai(self, name: str) -> dict[str, Any]:
        return self._json("GET", f"/v1/ais/{quote(name, safe='')}")

    def price(
        self, ai: str, question: Question, *, search: bool = False, allow_service: bool = False, max_tokens: Optional[int] = None
    ) -> str:
        """What a question costs at most, in USDC. Costs nothing to ask."""
        return self._json("POST", "/v1/price", self._body(ai, question, None, search, allow_service, max_tokens))["price"]

    def ask(
        self, ai: str, question: Question, *, max_price: Optional[str] = None, search: bool = False, allow_service: bool = False,
        max_tokens: Optional[int] = None,
    ) -> Answer:
        """
        Asks an open model by its id or an AI from the store by its name. Above `max_price`, in USDC as text, nothing is asked
        and nothing is paid. `allow_service` lets the AI ask the service of its maker, without it that never happens.
        """
        r = self._json("POST", "/v1/chat/completions", self._body(ai, question, max_price, search, allow_service, max_tokens))
        f = r["ferus"]
        return Answer(r["choices"][0]["message"]["content"], f["paid"], f["receipt"], f["model"], f["host"])

    def stream(
        self, ai: str, question: Question, *, max_price: Optional[str] = None, search: bool = False, allow_service: bool = False,
        max_tokens: Optional[int] = None,
    ) -> Stream:
        """The same as `ask`, word by word while it is written."""
        body = self._body(ai, question, max_price, search, allow_service, max_tokens)
        return Stream(self._call("POST", "/v1/chat/completions", {**body, "stream": True}))

    def picture(self, prompt: str, *, model: Optional[str] = None, size: Optional[str] = None, max_price: Optional[str] = None) -> Picture:
        body: dict[str, Any] = {"prompt": prompt, "ferus": {}}
        if model:
            body["model"] = model
        if size:
            body["size"] = size
        if max_price is not None:
            micro(max_price)
            body["ferus"]["max_price"] = max_price
        r = self._json("POST", "/v1/images/generations", body)
        return Picture(base64.b64decode(r["data"][0]["b64_json"]), r["ferus"]["paid"], r["ferus"]["receipt"])

    # ---- Money
    def limit(self) -> dict[str, Any]:
        """What the wallet approved and what is left of it. The USDC itself is in the wallet all the time."""
        return self._json("GET", "/v1/limit")

    def receipts(self) -> list[dict[str, Any]]:
        return self._json("GET", "/v1/receipts")

    def receipt(self, id: str) -> dict[str, Any]:
        """One receipt with its batch, and the proof that leads from it to the root on Solana."""
        return self._json("GET", f"/v1/receipts/{quote(id, safe='')}")

    def check_receipt(self, id: str) -> bool:
        """Checks a receipt against what stands on Solana, not against what this service says. False while its batch is still to come."""
        r = self.receipt(id)
        if r["batch"] is None or r["receipt"]["id"] != id:
            return False
        page = self._rpc.account(sol.roots_page(self.program, int(r["batch"])))
        root = sol.read_root(page, int(r["batch"])) if page else None
        return root is not None and sol.receipt_fits(r["receipt"], r["proof"], root)

    # ---- Whole jobs
    def job_price(self, job: dict[str, Any]) -> dict[str, Any]:
        """The most a job can cost, and its checks in plain words. Costs nothing to ask."""
        return self._json("POST", "/v1/jobs/price", job)

    def job(self, job: dict[str, Any], *, wallet: sol.Wallet, max_price: str, hours: int = 24) -> PlacedJob:
        """
        Orders a job. The wallet approves the most it may cost, and the USDC stays in the wallet until the test has passed.
        The transaction is compared with what was asked for before it is signed.
        """
        most = micro(max_price)
        r = self._json("POST", "/v1/jobs", {"job": job, "max_price": max_price, "hours": hours})
        self._same_program(r)
        amount = int(r["amount"])
        if micro(r["price"]) != amount or amount > most:
            raise ValueError("The price is above your limit. Nothing was signed.")
        worker = job.get("worker")
        want = sol.post_job(
            self.program, self.usdc, wallet.address, nonce=int(r["nonce"]), most=amount, deadline=int(r["deadline"]),
            version=sol.version_address(self.program, worker["ai"], worker["version"]) if worker else sol.SYSTEM,
            hires=job.get("hires") or 0, spec=bytes.fromhex(r["hash"]),
        )
        tx = base64.b64decode(r["transaction"])
        if sol.only_one(tx, wallet.address, self.program, sol.POST_JOB) != want:
            raise ValueError("This transaction is not the one that was asked for. It was not signed.")
        return PlacedJob(want.accounts[6], r["price"], self._rpc.land(wallet.sign_transaction(tx)))

    def pay_job(self, address: str, *, wallet: sol.Wallet) -> Optional[str]:
        """Pays a job that passed and is waiting. Never more than was approved for it. None when there is nothing to pay."""
        r = self._json("POST", f"/v1/jobs/{quote(address, safe='')}/pay", {})
        if not r["transaction"]:
            return None
        self._same_program(r)
        tx = base64.b64decode(r["transaction"])
        if sol.only_one(tx, wallet.address, self.program, sol.PAY_JOB).accounts[9:10] != [address]:
            raise ValueError("This transaction does something else than paying this job. It was not signed.")
        return self._rpc.land(wallet.sign_transaction(tx))

    def _same_program(self, r: dict[str, Any]) -> None:
        if r["program"] != self.program or r["usdc"] != self.usdc:
            raise ValueError("This is another program or another coin than the one you named. Nothing was signed.")

    def job_state(self, address: str) -> dict[str, Any]:
        return self._json("GET", f"/v1/jobs/{quote(address, safe='')}")

    def job_file(self, address: str, name: str) -> bytes:
        return self._read("GET", f"/v1/jobs/{quote(address, safe='')}/files/{quote(name, safe='')}")

    def wait_for_job(self, address: str, on_step: Optional[Callable[[str], Any]] = None) -> dict[str, Any]:
        """Waits until a job is over, or until it passed and only its payment is missing."""
        seen = 0
        while True:
            j = self.job_state(address)
            for step in j["steps"][seen:]:
                if on_step:
                    on_step(step["text"])
            seen = len(j["steps"])
            if j["state"] not in ("open", "working"):
                return j
            time.sleep(2)
