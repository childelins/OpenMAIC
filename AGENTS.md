# AGENTS.md

A fork of [THU-MAIC/OpenMAIC][upstream] building a tablet-first interactive
education product on top of it. `main` tracks upstream, so keep changes at the
seams — a new module beside a core one, a replaced implementation, a new route.
Restructuring `lib/`, `components/`, or the `@openmaic/*` packages is what turns
a fork into a rewrite.

Branch names, commit messages, and the CI checks follow
[CONTRIBUTING.md][contributing].

## Where the fork's decisions live

**iPad, classroom UI, accounts, or server API → read [`design/ipad-handoff.md`][handoff]
before starting.** It names the next change to make, carries the provider-config
trap, and indexes the three other documents in `design/`.

Design docs live in `design/`. `.gitignore` reserves `/docs` for generated
output, so a document written there is never committed.

## Traps that bite regardless of task

**A stale Turbopack cache answers Next's 404 for a route that compiles fine** —
the log says `○ Compiling /your-route` while the response is
`404: This page could not be found`. Request a route you know works: if that one
404s too, the route manifest is stale rather than your code.

`rm -rf .next/dev` is the usual fix but it is **not always enough** — it was
observed surviving a `.next/dev` wipe, with every dynamic route (`/classroom/[id]`,
`/prototype/ipad-classroom`) returning 404 while `/` stayed 200. Wiping the whole
`.next` and restarting fixed it. Start with `.next/dev`; if the 404s persist, take
the whole directory rather than concluding your route is broken.

**`app/prototype/`, `app/spike/`, `components/prototype/`, and
`scripts/spike-api-contract.mjs` are throwaway.** Each says so in its own header,
each is paired with the milestone that deletes it, and none of it was written
with tests or error handling. `app/prototype/ipad-classroom/` is the design
reference for the chosen classroom shell: it stays until that shell exists in
`components/classroom/`, written to production standard.

[upstream]: https://github.com/THU-MAIC/OpenMAIC
[contributing]: ./CONTRIBUTING.md
[handoff]: ./design/ipad-handoff.md
