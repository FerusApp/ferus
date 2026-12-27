"""The part that touches Solana: addresses, receipts, and the look at a transaction before a wallet signs it.

It does the same as packages/sdk/src/chain, and tests/vectors.json holds what that code gives for the same input.
"""
from __future__ import annotations

import base64
import hashlib
import json
import re
import time
import urllib.error
import urllib.request
from typing import Any, NamedTuple, Optional

SYSTEM = "11111111111111111111111111111111"
TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
ASSOCIATED = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
COMPUTE = "ComputeBudget111111111111111111111111111111"
ROOTS_PER_PAGE = 200
POST_JOB = 30
PAY_JOB = 33
#: More than this on top, in millionths of a lamport per unit, is a network fee nobody would agree to.
MOST_FEE = 50_000_000

# ---- Addresses
_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
_VALUE = {c: i for i, c in enumerate(_ALPHABET)}


def to_base58(data: bytes) -> str:
    n, out = int.from_bytes(data, "big"), ""
    while n:
        n, rest = divmod(n, 58)
        out = _ALPHABET[rest] + out
    return "1" * (len(data) - len(data.lstrip(b"\0"))) + out


def address_bytes(address: str) -> bytes:
    """The 32 bytes of an address. Anything else is refused."""
    if isinstance(address, str) and 32 <= len(address) <= 44 and all(c in _VALUE for c in address):
        n = 0
        for c in address:
            n = n * 58 + _VALUE[c]
        data = b"\0" * (len(address) - len(address.lstrip("1"))) + n.to_bytes((n.bit_length() + 7) // 8, "big")
        if len(data) == 32:
            return data
    raise ValueError("This is not a Solana address.")


_P = 2**255 - 19
_D = -121665 * pow(121666, _P - 2, _P) % _P


def _on_curve(data: bytes) -> bool:
    y = int.from_bytes(data, "little")
    sign, y = y >> 255, y & (2**255 - 1)
    if y >= _P:
        return False
    x2 = (y * y - 1) * pow(_D * y * y + 1, _P - 2, _P) % _P
    if x2 == 0:
        return not sign
    return pow(x2, (_P - 1) // 2, _P) == 1


def derive(program: str, *seeds: bytes) -> str:
    """The address a program owns for these seeds."""
    end = address_bytes(program) + b"ProgramDerivedAddress"
    for bump in range(255, -1, -1):
        h = hashlib.sha256(b"".join(seeds) + bytes([bump]) + end).digest()
        if not _on_curve(h):
            return to_base58(h)
    raise ValueError("No address for these seeds.")


def token_address(wallet: str, mint: str) -> str:
    return derive(ASSOCIATED, address_bytes(wallet), address_bytes(TOKEN), address_bytes(mint))


def _u32(n: int) -> bytes:
    return n.to_bytes(4, "little")


def _u64(n: int) -> bytes:
    return n.to_bytes(8, "little")


def version_address(program: str, ai: str, number: int) -> str:
    """Where one version of an AI stands. The name of an AI on Solana is the hash of its short name."""
    at = derive(program, b"ai", hashlib.sha256(ai.encode()).digest())
    return derive(program, b"version", address_bytes(at), _u32(number))


def job_address(program: str, wallet: str, nonce: int) -> str:
    return derive(program, b"job", address_bytes(wallet), _u64(nonce))


# ---- Receipts
_FIELDS = ("id", "wallet", "kind", "ai", "version", "model", "host", "shown", "paid", "at", "words")
_HASH = re.compile(r"[0-9a-f]{64}")


def receipt_leaf(receipt: dict[str, Any]) -> str:
    """One fixed way to write a receipt down, so that everybody gets the same hash."""
    text = json.dumps([receipt.get(f) for f in _FIELDS], ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(b"\0" + text.encode()).hexdigest()


def receipt_fits(receipt: dict[str, Any], proof: list[dict[str, str]], root: str) -> bool:
    """True when this receipt is part of the batch with this root."""
    h = receipt_leaf(receipt)
    for step in proof:
        if not _HASH.fullmatch(step["hash"]):
            return False
        pair = step["hash"] + h if step["side"] == "left" else h + step["hash"]
        h = hashlib.sha256(b"\1" + bytes.fromhex(pair)).hexdigest()
    return h == root


def roots_page(program: str, batch: int) -> str:
    return derive(program, b"roots", _u32(batch // ROOTS_PER_PAGE))


def read_root(page: bytes, batch: int) -> Optional[str]:
    """The root of one batch, or None while it is not written yet."""
    at = 8 + batch % ROOTS_PER_PAGE * 48
    if page[:1] != b"\x09" or len(page) < at + 48:
        raise ValueError("This account is not what it should be.")
    return page[at : at + 32].hex() if any(page[at + 32 : at + 40]) else None


# ---- Transactions
class Instruction(NamedTuple):
    program: str
    accounts: list[str]
    data: bytes


class _Reader:
    def __init__(self, data: bytes) -> None:
        self.data, self.at = data, 0

    def take(self, n: int) -> bytes:
        part = self.data[self.at : self.at + n]
        if len(part) != n:
            raise ValueError("This transaction cannot be read.")
        self.at += n
        return part

    def compact(self) -> int:
        n = 0
        for shift in (0, 7, 14):
            x = self.take(1)[0]
            n |= (x & 127) << shift
            if x < 128:
                return n
        raise ValueError("This transaction cannot be read.")


def split_transaction(tx: bytes) -> tuple[list[bytes], bytes]:
    r = _Reader(tx)
    signatures = [r.take(64) for _ in range(r.compact())]
    return signatures, tx[r.at :]


def read_message(message: bytes) -> tuple[list[str], list[Instruction]]:
    """Reads a message back into its signers and instructions. Refuses everything it does not fully understand."""
    r = _Reader(message)
    signed = r.take(3)[0]
    if signed & 128:
        raise ValueError("This transaction cannot be read.")
    keys = [to_base58(r.take(32)) for _ in range(r.compact())]
    r.take(32)
    out = []
    try:
        for _ in range(r.compact()):
            program = keys[r.take(1)[0]]
            accounts = [keys[i] for i in r.take(r.compact())]
            out.append(Instruction(program, accounts, r.take(r.compact())))
    except IndexError:
        raise ValueError("This transaction cannot be read.") from None
    if r.at != len(message) or len(keys) < signed:
        raise ValueError("This transaction cannot be read.")
    return keys[:signed], out


def only_one(tx: bytes, wallet: str, program: str, kind: int) -> Instruction:
    """
    Raises unless a transaction is paid by this wallet and does one single thing, an instruction of this kind of the Ferus
    program. Next to it only the fee for the network and the wallet's own token account may stand.
    """
    no = ValueError("This transaction does something else than it should. It was not signed.")
    signers, instructions = read_message(split_transaction(tx)[1])
    if signers[:1] != [wallet] or len(signers) > 2:
        raise no
    found = []
    for i in instructions:
        if i.program == COMPUTE:
            if i.data[:1] == b"\3" and int.from_bytes(i.data[1:9], "little") > MOST_FEE:
                raise no
        elif i.program == ASSOCIATED:
            if len(i.accounts) < 3 or i.accounts[0] != wallet or i.accounts[2] != wallet:
                raise no
        elif i.program == program and i.data[:1] == bytes([kind]):
            found.append(i)
        else:
            raise no
    if len(found) != 1:
        raise no
    return found[0]


def post_job(program: str, usdc: str, wallet: str, *, nonce: int, version: str, most: int, deadline: int, hires: int, spec: bytes) -> Instruction:
    """The instruction that orders a job, exactly as it was asked for."""
    accounts = [
        wallet, derive(program, b"config"), derive(program, b"user", address_bytes(wallet)), token_address(wallet, usdc), usdc, TOKEN,
        job_address(program, wallet, nonce), version, SYSTEM,
    ]
    return Instruction(program, accounts, bytes([POST_JOB]) + _u64(most) + _u64(deadline) + bytes([hires]) + spec)


class Wallet:
    """A wallet on this machine. It signs here and its secret is never sent anywhere."""

    def __init__(self, secret: bytes) -> None:
        """From the 64 bytes that Solana tools write to a file, or from a 32 byte seed."""
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
        from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

        secret = bytes(secret)
        if len(secret) not in (32, 64):
            raise ValueError("A wallet file has 64 numbers.")
        self._key = Ed25519PrivateKey.from_private_bytes(secret[:32])
        public = self._key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
        if len(secret) == 64 and secret[32:] != public:
            raise ValueError("This wallet file is damaged.")
        self.address = to_base58(public)

    @classmethod
    def from_file(cls, path: Any) -> Wallet:
        with open(path, encoding="utf-8") as f:
            return cls(bytes(json.load(f)))

    def __repr__(self) -> str:
        return f"Wallet({self.address})"

    def sign(self, message: bytes) -> bytes:
        return self._key.sign(message)

    def sign_transaction(self, tx: bytes) -> bytes:
        """Adds the signature of this wallet. Places of other signers stay as they are."""
        signatures, message = split_transaction(tx)
        signers = read_message(message)[0]
        if self.address not in signers or len(signatures) != len(signers) or len(signatures) > 127:
            raise ValueError("This wallet is not asked to sign here.")
        signatures[signers.index(self.address)] = self.sign(message)
        return bytes([len(signatures)]) + b"".join(signatures) + message


# ---- The node
class ChainError(Exception):
    """Solana refused something or could not be reached. `signature` is there once a transaction was sent."""

    def __init__(self, message: str, detail: Any = None, signature: Optional[str] = None) -> None:
        super().__init__(message)
        self.detail = detail
        self.signature = signature


class Rpc:
    """The few calls to a Solana node that Ferus needs."""

    def __init__(self, url: str) -> None:
        self.url = url

    def call(self, method: str, params: list[Any]) -> Any:
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
        last: Any = None
        for attempt in range(4):
            if attempt:
                time.sleep(0.3 * 2**attempt)
            q = urllib.request.Request(self.url, body, {"content-type": "application/json", "user-agent": "ferus-python"})
            try:
                with urllib.request.urlopen(q, timeout=20) as r:
                    x = json.load(r)
            except urllib.error.HTTPError as e:
                if e.code != 429 and e.code < 500:
                    raise ChainError(f"The Solana node answered {e.code}.") from None
                last = e
                continue
            except (OSError, ValueError) as e:
                last = e
                continue
            if x.get("error"):
                raise ChainError(x["error"].get("message", "Solana refused this."), x["error"].get("data"))
            return x.get("result")
        raise ChainError("Solana cannot be reached right now.", str(last))

    def account(self, address: str) -> Optional[bytes]:
        v = self.call("getMultipleAccounts", [[address], {"encoding": "base64", "commitment": "confirmed"}])["value"][0]
        return base64.b64decode(v["data"][0]) if v else None

    def land(self, tx: bytes) -> str:
        """Sends a signed transaction and waits until it counts."""
        last_block = self.call("getLatestBlockhash", [{"commitment": "confirmed"}])["value"]["lastValidBlockHeight"]
        signature = self.call(
            "sendTransaction",
            [base64.b64encode(tx).decode(), {"encoding": "base64", "preflightCommitment": "confirmed", "maxRetries": 5}],
        )
        i = 0
        while True:
            try:
                s = self.call("getSignatureStatuses", [[signature], {"searchTransactionHistory": i > 20}])["value"][0]
                if s and s.get("err"):
                    raise ChainError("The transaction was refused.", s["err"])
                if s and s.get("confirmationStatus") in ("confirmed", "finalized"):
                    return signature
                if not s and i % 5 == 4 and self.call("getBlockHeight", [{"commitment": "confirmed"}]) > last_block:
                    raise ChainError("The transaction did not make it in time.", "expired")
            except ChainError as e:
                e.signature = signature
                raise
            i += 1
            time.sleep(0.4)
