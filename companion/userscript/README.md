# Rewards Redemption 15.11.2 · testing only

Open **Rewards Redemption 15.11.2** from Tampermonkey on an eligible page. The menu invokes the existing v15.11 workspace, including its saved Auto and Clipboard settings. Do not run another rewards tool alongside it. No automatic updates.

The hosted job builds the artifact with `python3 companion/userscript/build.py` at repository root and prints the SHA-256 and Git blob for release matching. Use only the pinned v15.11 source and the bounded stop-message patch. Only the menu is simulated in the browser parity fixture. Native Tampermonkey and live merchant acceptance remain open.

## Testing checkpoint

Diagnostic fallback only. [Hosted acceptance](https://github.com/dotsthewarlock/rewards/actions/runs/50205369790) on 3b5b8c95ddd8769c703333ed51825a8d94df802a and independent static review cover the diagnostic change. Native cause unresolved. A disabled same-node input advanced in synthetic replay. Field replacement, value changes, duplicate fields and address changes are fault injections. The label reports the stop site and a snapshot at refusal, not verified causation. No extra retries or relaxed checks. G7, live claims and Stable remain on hold. Writer released.

SHA-256 d21e0328b3cc44909122de50881957624ec17186d8311761a45893aa4015e99f · Git blob ae5191662512bb66441d3f5a1ba96de56191533c.

For rollback, resolve unfinished attempts before switching. Disable this version, [restore v15.11.1](https://raw.githubusercontent.com/dotsthewarlock/rewards/10d781c2f7ebc6d16ccaad4f2277b95d618facc4/companion/userscript/Rewards-Redemption-v15.11.1.user.js) and use a fresh eligible page. Never clear storage or replay an uncertain claim.
