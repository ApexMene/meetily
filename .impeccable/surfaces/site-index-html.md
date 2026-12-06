---
version: 1
slug: "site-index-html"
primary_target: "site/index.html"
related_targets: ["site/download/index.html","site/install/index.html"]
---

## Scope

Product site for the Meetily fork: `site/index.html` (landing, Persuade), `site/download/` (Persuade/Operate: get the right file), `site/install/` (Read: Windows install + first run). English. Static, GitHub Pages under `/meetily/`.

Audience: people the maintainer sends to see what the fork does, and portfolio readers. Action: Download for Windows (latest GitHub release, asset-driven, fallback to Releases page). Proof: real app screenshots in docs/screenshots and the README comparison with meeting bots. Constraints: app's own visual system (frontend/src/app/globals.css), credit upstream, no invented claims.

## Direction contract

THESIS: One synthetic meeting becomes its three artifacts (live transcript, summary with action items, a dated .md note) shown as real app panels. Refuses the split hero with a laptop mockup and a row of icon cards.

OWN-WORLD: The app's Linear graphite and neutral light ramps (#1a1b1d / #1f2023 / #28292d hairlines; #f9f9fb / #fff), one red tally (#e5484d / #d92d36) only for recording and the primary action dot, Inter for UI, JetBrains Mono only for timecodes, versions, file names and shortcuts; 12px panels, 8px controls.

STORY: Visitor learns nothing joins the call and the PC does the transcription; sees the interface; downloads; installs with the guide.

FIRST VIEWPORT: Left column ~520px: headline, one paragraph, Download for Windows (dot + label) and secondary link, mono version line. Right: three app panels stacked diagonally, transcript on top with ticking timecode.

FORM: Structure "one meeting, three artifacts", position 7 of 7 on the ordered list, dealt lead. seed:2a7ee5d9799efd5f. Raise from gate-board challenger: a speaker label changes in place (Other 2 to Anna Rossi) and holds its highlight. Signature interaction: the stack plays once (lines arrive, name resolves, action item checks into the summary, note file appears); reduced motion and no-JS show the final state.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
