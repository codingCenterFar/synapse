# Synapse Studio: implementation decisions

Source: UI/UX Pro Max official skill, fetched 2026-12-09 from https://github.com/nextlevelbuilder/ui-ux-pro-max-skill . `MASTER.md` retains the generated baseline. This page overrides its palette and font for the requested redesign.

- Layout: a compact app shell; fixed navigation, persistent project context, short progress navigation, canvas first. No marketing hero or decorative KPI cards in the editing flow.
- Palette: ink `#202338`, action violet `#6258e8`, canvas `#ffffff`, app background `#f5f6fa`, readable secondary text `#687087`. The violet family separates this redesign from the previous green interface; chemical element colors remain standard.
- Typography: bundled Inter Variable and operating-system Chinese fonts. Body 16px, ordinary controls 14px, metadata 12px. No external font request required.
- Components: Radix Select/Dialog/Tooltip, visible keyboard focus, clear hover/pressed/disabled/loading states, named icon controls. Mobile hit targets 44px; desktop dense tools at least 36px with tooltips.
- Workflows: progressive disclosure in the chemistry editor; common tools by default, complete professional tools on request. Route exploration preserves selected-vs-preview semantics. Workflow operation properties appear in a schema-driven inspector.
- Graphs: use searchable candidates and node search, overview/detail modes, layout off the main thread, and explicit synthetic complexity fixtures. Never label rendering fixtures as predictions.
- Drag alternatives: click-to-add nodes and explicit connection controls accompany drag operations.
- Motion: 150–200ms state transitions, no decorative continuous animation except an actual loading state; respect reduced motion.
- Skill searches: scientific workbench design-system matched an app-shell productivity pattern; `dragging movements` matched accessibility guidance. The two React stack searches returned no matches, so component implementation follows the skill's general keyboard/focus/form guidance and Radix primitives instead of claiming a database match.

Validation targets: 390/768/1440px layout; keyboard Select/Dialog; chemical tool actions and reaction round trip; 32/128/512-node graphs and 120 candidates; workflow import, schema validation, connection constraints, undo/redo and reload persistence. Results must be recorded separately from these targets.
