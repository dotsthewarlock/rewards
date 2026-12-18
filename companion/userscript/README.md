# Rewards Redemption 15.11.1 · testing only

Open **Rewards Redemption 15.11.1** from Tampermonkey on an eligible page. The menu invokes the existing v15.11 workspace, including its saved Auto and Clipboard settings. Do not run another rewards tool alongside it. No automatic updates.

The hosted job builds the artifact with `python3 companion/userscript/build.py` at repository root and prints the SHA-256 and Git blob for release matching. Keep the engine unchanged. Only the menu is simulated in the browser parity fixture. Native Tampermonkey and live merchant acceptance remain open.

For rollback, stop first and resolve unfinished or uncertain attempts. Disable this userscript, open a fresh eligible page and return to the [original launcher](https://dotsthewarlock.github.io/rewards/companion/launcher/) using Regular. Preserve campaign data. Never retry an uncertain claim.

## Testing checkpoint

G1–G6 passed for [candidate 42b9773](https://github.com/dotsthewarlock/rewards/actions/runs/50203973861). Independent static review of a90ed65 covered the unchanged wrapper, generator and tests. The following revision added Git blob logging and rollback documentation. Frozen engine blob 4a4f1dbea9fdd36e1b9e6e0491fc640558ad5307. Testing artifact SHA-256 `68076053ed5ad9e9e8e3e8dc20c43f359239ee2ccf6bae0695b155f6ac5528f0`, Git blob `a21b2934dadd92db44c6f85451c667c5e6b844f7`. No active writer. G7 pending native evidence. Live transactions, channel changes and Stable promotion remain on hold.
