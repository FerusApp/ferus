"""Ask any AI on Ferus from Python.

    from ferus import Ferus

    ferus = Ferus(token=os.environ["FERUS_TOKEN"])
    answer = ferus.ask("glm-5.3-flash-uncensored", "What is wrong with my plan?")
    print(answer.text, answer.paid)
"""
from ._client import NODE, PROGRAM, USDC, Answer, Ferus, FerusError, Picture, PlacedJob, Stream
from ._solana import ChainError, Wallet

__version__ = "0.1.0"
__all__ = ["Answer", "ChainError", "Ferus", "FerusError", "NODE", "PROGRAM", "Picture", "PlacedJob", "Stream", "USDC", "Wallet"]
