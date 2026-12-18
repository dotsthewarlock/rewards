"""Generate the single testing artifact. Never transform the accepted engine."""
from hashlib import sha256
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
BASE = HERE.parent / "launcher/releases/15.11/Redeem_Prepaid_Rewards_v15.11.js"
NAME = "Rewards-Redemption-v15.11.1.user.js"
DIGEST = "40a95f83d792b2d37887c8a08ca94fd02ccb018518041274bb2039d5356a3e33"


def build():
    engine = BASE.read_bytes()
    if sha256(engine).hexdigest() != DIGEST:
        raise ValueError("Unexpected v15.11 source")
    start, end = (HERE / "menu.js.in").read_bytes().split(b"/*ENGINE*/")
    return start + engine + end


if __name__ == "__main__":
    artifact = build()
    if len(sys.argv) > 1:
        assert Path(sys.argv[1]).read_bytes() == artifact
    else:
        Path(NAME).write_bytes(artifact)
    print("EXACT", NAME, len(artifact), sha256(artifact).hexdigest(), flush=True)
