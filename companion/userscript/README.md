# Rewards Redemption 15.11.1 · testing only

Open **Rewards Redemption 15.11.1** from Tampermonkey on an eligible page. The menu invokes the existing v15.11 workspace, including its saved Auto and Clipboard settings. Do not run another rewards tool alongside it. No automatic updates.

The hosted job builds the artifact with `python3 companion/userscript/build.py` at repository root and prints the SHA-256 and Git blob for release matching. Keep the engine unchanged. Only the menu is simulated in the browser parity fixture. Native Tampermonkey and live merchant acceptance remain open.

For rollback, stop first and resolve unfinished or uncertain attempts. Disable this userscript, open a fresh eligible page and return to the [original launcher](https://dotsthewarlock.github.io/rewards/companion/launcher/) using Regular. Preserve campaign data. Never retry an uncertain claim.
