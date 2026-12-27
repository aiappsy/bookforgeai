# BookForgeAI / Manus — Shared Agent Sync Protocol (Antigravity ↔ OpenGravity)

This repository (`https://github.com/aiappsy/bookforgeai.git`, branch `main`) is the **single source of truth** shared between **Antigravity** and **OpenGravity**.

## Mandatory Continuous Sync Rules

1. **Pull Before Editing (Always)**
   - Before making any code or config edits, always run:
     ```bash
     git fetch origin
     git pull --rebase origin main
     ```
   - Never start editing on top of a stale `main` branch.

2. **Verify, Commit & Push After Every Completed Change (Always)**
   - After finishing edits, always run `npm run lint` (`tsc --noEmit`) and `npm run build`.
   - Immediately stage, commit, and push clean changes to `origin/main`:
     ```bash
     git add <changed-files>
     git commit -m "<clear conventional commit message>"
     git push origin main
     ```
   - If `git push` is rejected because the other agent pushed in the meantime, run `git pull --rebase origin main`, re-verify the build, and push again.
   - **Never deploy to Firebase Hosting without also pushing the exact same commit to `origin/main`.**

3. **Security & Clean Working Tree**
   - **Never commit** `.env`, `.env.local`, API keys, or `.firebase/` cache files.
   - Keep BYOK API keys strictly in user `localStorage` / user Firestore settings, never bundled into `dist/`.
