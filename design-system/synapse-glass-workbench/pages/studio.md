# Studio: explicit user-requested material override

User requested modern, technological glassmorphism after rejecting the prior flat dashboard. This file overrides the generated MASTER style. Keep the application-shell pattern, but use the explicit Glassmorphism domain guidance and Apple HIG material hierarchy. Research rationale: docs/INTERACTION_DESIGN.md.

Actual tokens and state variants live in src/glass.css. Default is dark ink-blue with low-frequency violet/cyan light fields; a persisted light-glass mode is available from the top toolbar. Use glass for navigation, toolbars and inspector surfaces. Never blur scientific content or invert element colors. Chemical drawing retains a neutral bright canvas; route and experiment graphs use a transparent dark grid with readable nodes.

The experiment model is start/end boundaries → resizable platform containers → owned operation children. The reference image is an information/interaction structure reference, not a request to reproduce its legacy flat styling. Metadata, parameter composition and material review form three distinct stages.

Readability, focus state, fallback without backdrop-filter, reduced motion and reduced transparency are part of the implementation. Ordinary text is neutral high contrast; accent color is reserved for selected/active states. Never claim complete WCAG conformance based on visual inspection alone.

The workbench uses 13px text for desktop controls, 12px secondary labels and 11px captions. Titles follow the role of each panel. Keep drawing and parameter surfaces ahead of descriptions and status copy. Reserve the full sidebar for wide screens and use an icon rail or drawer at narrower widths. Maintain 44px targets for primary touch controls and 16px editable text in phone forms.
