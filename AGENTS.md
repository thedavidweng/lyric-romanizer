# lyric-romanizer

- Run `mise run gate` before every push (`hk.pkl` enforces this on `pre-push`).
- Keep this single root `AGENTS.md`; never add `CLAUDE.md`, `GEMINI.md`, `.cursorrules`, `.windsurfrules`, or `.clinerules`.
- Standards baseline: `thedavidweng/home` (`docs/standards.md`).
- Domain vocabulary: [GLOSSARY.md](GLOSSARY.md) · Architecture decisions: [docs/adr/](docs/adr/).
- Skills (reference only; install project-level via `npx skills add <pkg> -a codex`): `mattpocock/skills` (engineering/review), `emilkowalski/skills` (design/UI/motion), `thedavidweng/skills` (maintenance).

## Commands

- Install: `bun install --frozen-lockfile`
- Checks: `bun run vp check`, `bun run typecheck`, `bun run build`, `bun run test`, `bun run smoke`, `bun run verify`, or `mise run gate`
