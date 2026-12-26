---
name: human-crafted-frontend-design
description: >-
  Use this skill when designing, building, or redesigning frontend interfaces,
  design systems, landing pages, dashboards, or web application views where
  distinctive, domain-authentic, human-crafted visual quality is required.
  Enforces industry-specific art direction, typography, intentional color
  systems, reusable tokens, accessibility, performance, a sample-first approval
  workflow, visual screenshot review, and design self-critique.
---

# Human-Crafted Frontend Design

Build frontend interfaces that feel intentionally art-directed by a senior product designer—not generated from a generic AI template. Every design decision must serve the domain, the user's real workflow, and visual craft.

---

## 1. Workflow Overview (Phase-Wise Execution)

Never redesign or implement an entire multi-view application in one blind sweep. Follow these phases in order:

1. **Phase 0 — Project & Domain Audit**: Inspect existing codebase conventions, design tokens, framework setup, CSS pipeline, routing, and target user workflows before proposing or writing UI code.
2. **Phase 1 — Art Direction & Token Specification**: Define the industry-specific visual language, typography scale, color token map, surface hierarchy, and layout grammar.
3. **Phase 2 — Sample-First Prototype (Approval Gate)**: Implement **one** representative, production-grade vertical slice (e.g., the primary hero/workspace view or core component suite) using the proposed tokens and layout grammar.
4. **Phase 3 — Visual Screenshot Review & Self-Critique**: Render the sample in a real browser across desktop and mobile viewports, capture screenshots, inspect every detail, and run the self-critique rubric to fix defects before sharing.
5. **Phase 4 — User Approval Checkpoint**: Present the live/screenshot-verified sample and brief design rationale to the user. **Stop and wait for explicit approval** (or requested revisions) before scaling to other pages or modules.
6. **Phase 5 — Reusable Design System Hardening**: Lock in shared primitives, CSS variables/theme tokens, states, and documentation once the sample direction is approved.
7. **Phase 6 — Phased Rollout & Final QA**: Implement remaining views incrementally by priority module, running responsive, accessibility, performance, and screenshot checks at the end of each phase.

---

## 2. Industry-Specific Visual Design

Start from the real-world physical and operational environment of the product rather than generic SaaS aesthetics:

- **Identify the Domain Archetype & Context**:
  - *Hospitality / Culinary / Hotel Operations*: Warm tactility balanced with crisp operational legibility. Back-of-house tools (POS, KDS) demand high-contrast scannability, large hit targets, and zero decorative clutter; guest-facing or executive views can carry refined editorial warmth (linen/stone neutrals, brass/terracotta/deep forest or maritime navy accents).
  - *Fintech / Analytics / Enterprise Ops*: Precision, calm authority, hairline structural borders, tabular numeric discipline, restrained status semantics, high information density without visual noise.
  - *Creative / Editorial / Brand Marketing*: Expressive serif or grotesque display typography, asymmetric grid tension, generous negative space, curated photography with clear focal hierarchy.
  - *Developer / Technical Tools*: Crisp monospace pairing, keyboard-first affordances, dense-but-airy alignment, subtle surface elevation over heavy drop shadows.
- **Calibrate Visual Density to Task Frequency**:
  - High-frequency operator screens: compact spacing, instant status differentiation, minimal chrome, keyboard/touch efficiency.
  - Discovery/marketing/onboarding screens: breathing room, clear narrative pacing, focused single-column or editorial split sections.
- **Avoid Cross-Domain Mismatch**: Do not apply playful consumer-app roundedness to mission-critical operational consoles, or sterile spreadsheet grids to luxury hospitality experiences.

---

## 3. Strong Typography & Visual Hierarchy

Typography carries 70% of perceived craft. Establish hierarchy through scale, weight, tracking, and tone—not by wrapping everything in boxes.

- **Intentional Font Pairing**:
  - Pair at most 2 families (plus monospace where needed): e.g., an expressive display/heading face + a highly legible UI sans, or a refined editorial sans with distinct weight contrast.
  - Use a dedicated monospace font (`JetBrains Mono`, `IBM Plex Mono`, etc.) only for tabular codes, SKUs, timestamps, terminal output, or financial figures when it improves alignment.
- **Numeric Discipline**:
  - Always apply `font-variant-numeric: tabular-nums` on prices, KPI counters, table columns, timers, percentages, and invoices so numbers align vertically and never jitter on updates.
- **Scale & Proportions**:
  - Define a clear modular scale (`display`, `h1`, `h2`, `h3`, `body`, `body-sm`, `caption/overline`) with distinct jumps—avoid timid 1px–2px differences between heading levels.
  - Tighten letter-spacing slightly on large display headings (`-0.02em` to `-0.03em`) and keep `line-height` tight (`1.05`–`1.2`).
  - Keep body copy comfortable (`14px`–`16px`, `line-height: 1.5`–`1.65`) and constrain prose measure to `55ch`–`72ch`.
  - Use uppercase micro-labels sparingly (`11px`–`12px`, `letter-spacing: 0.06em`–`0.08em`, medium/semibold weight) for section kickers or table headers.
- **Hierarchy Without Clutter**:
  - Lead every view with one unmistakable primary focal point.
  - Differentiate primary, secondary, and muted text via ink contrast (`ink-primary`, `ink-secondary`, `ink-muted`) rather than shrinking everything below readable size.

---

## 4. Intentional Color Systems

Design color as a functional architecture, not decoration:

- **60-30-10 Balance**:
  - ~60% calm canvas/background surfaces.
  - ~30% elevated surfaces, subtle structural borders, and neutral ink hierarchy.
  - ~10% deliberate brand primary, interactive accents, and semantic state indicators.
- **Surface & Elevation Layering**:
  - Build a tinted neutral scale (warm stone, cool slate, or crisp ivory) instead of pure `#000000` or lifeless gray.
  - Distinguish layers using subtle tonal shifts (`canvas` -> `surface` -> `surface-elevated`) and `1px` hairline borders before reaching for heavy drop shadows.
- **Semantic & Status Discipline**:
  - Reserve red, amber, green, and blue strictly for semantic meanings (error/urgent, warning/pending, success/ready, info/active). Never use semantic status colors as random decorative tags.
  - Pair status badges with soft tinted fills and high-contrast text (plus an icon or label—never rely on color alone).
- **Contrast Verification**:
  - Body text and interactive labels: >= 4.5:1 (WCAG AA).
  - Large headings (>= 24px or >= 18.6px bold), icons, and input/focus borders: >= 3:1.

---

## 5. Creative but Functional Layouts

Layouts must look composed and memorable while remaining effortless to scan and operate:

- **Visual Rhythm & Composition**:
  - Mix structural rhythms across a page or workspace: e.g., an editorial hero or command summary bar, followed by an asymmetric 7/5 or 8/4 split, or a purposeful bento grid where card spans reflect actual data priority.
  - Vary container treatments intentionally—use open canvas sections, subtle divider rules, and inset panels instead of putting every element inside an identical rounded white card.
- **Functional Anchors**:
  - Keep navigation predictable, primary actions immediately discoverable, and critical controls pinned or within natural eye-scan flow (F-pattern for lists/tables, Z-pattern for landing/overview).
  - Align elements to a consistent spatial grid (4px/8px base unit) so edges, baselines, and gutters snap cleanly.
- **Meaningful Empty, Loading, & Edge States**:
  - Design realistic skeleton loaders, crisp empty states with clear next actions, long-text truncation (`truncate` / `line-clamp` with tooltip or wrap rules), and concise inline error states from day one.

---

## 6. Professional Image Selection

Imagery should elevate credibility and match the product's tone:

- **Curated & Cohesive Photography**:
  - Select photography with consistent lighting, color temperature, and composition. Avoid overly staged stock clichés (forced smiles, floating laptops, generic handshakes).
  - Match orientation to container aspect ratio (`aspect-[16/10]`, `aspect-square`, `aspect-[4/3]`) and enforce `object-cover` with explicit focal positioning (`object-center`, `object-top` for portraits).
- **Vector Graphics & Iconography**:
  - Use a single, consistent icon set with uniform stroke weight and sizing (`16px` inline, `20px` controls, `24px` section anchors).
  - Use custom inline SVGs only when they add genuine domain clarity (diagrams, floorplans, brand marks)—not generic decorative squiggles.
- **Resilience**:
  - Always provide clean image fallback backgrounds/placeholders and meaningful `alt` attributes (or `alt=""` for purely decorative visuals).

---

## 7. Avoidance of Generic AI Design Patterns

Actively audit and reject common "AI-generated UI" tells:

| Generic AI Anti-Pattern | Human-Crafted Alternative |
| :--- | :--- |
| Purple/indigo-to-cyan gradients on dark or white cards | Domain-authentic palettes anchored in refined neutrals and 1–2 disciplined accents |
| Identical 3-column equal-height feature cards with centered icon circles | Priority-weighted layouts (asymmetric splits, purposeful grids, varied visual density) |
| Excessive glassmorphism (`backdrop-blur`), neon glows, and floating background blobs | Crisp surface hierarchy with tonal elevation, hairline borders, and tactile depth |
| Generic copy ("Elevate your workflow", "Seamless", "Next-gen", sparkle emojis) | Concrete, domain-specific microcopy grounded in real user actions and outcomes |
| Fake/decorative sparklines, random progress bars, or placeholder "99.9%" metrics | Meaningful data visualizations with labeled axes, units, timeframes, and real states |
| Thick `box-shadow` stacks on every element | Subtle `1px` borders + restrained elevation reserved for popovers, modals, and active focus |
| Unaligned icons, mismatched corner radii, inconsistent padding | Strict 4/8px spacing grid and nested radius harmony (`outerRadius = innerRadius + padding`) |

---

## 8. Reusable Design Systems

Build for maintainability across the project—never scatter one-off magic values:

- **Tokenize First**:
  - Define semantic tokens in CSS custom properties and/or the project's styling config (e.g., Tailwind theme):
    - Surfaces: `--bg-canvas`, `--bg-surface`, `--bg-elevated`, `--bg-muted`
    - Ink: `--ink-primary`, `--ink-secondary`, `--ink-muted`, `--ink-inverse`
    - Borders: `--border-subtle`, `--border-strong`, `--border-focus`
    - Brand & Semantic: `--accent-primary`, `--accent-hover`, `--status-success`, `--status-warning`, `--status-danger`
    - Typography, Radius, Elevation, Spacing scale
- **Composable Primitives**:
  - Standardize shared building blocks before scaling screens: Buttons (primary, secondary, ghost, danger, icon-only), Inputs/Selects, Badges/Status Pills, Data Tables, Cards/Panels, Dialogs/Drawers, Toasts, and Tabs.
  - Ensure all interactive primitives share consistent height steps (`sm`, `md`, `lg`), focus rings, disabled states, and loading indicators.
- **Respect Project Stack**:
  - Integrate cleanly with the workspace's existing architecture (e.g., Angular standalone components, Tailwind config, global stylesheets) without introducing conflicting CSS frameworks or duplicate token files.

---

## 9. Responsive Design

Design fluidly across real device constraints, not just a 1440px monitor:

- **Target Breakpoints**: Verify at mobile (`375px`–`390px`), tablet (`768px`), laptop (`1024px`–`1280px`), and wide desktop (`1440px+`).
- **Adaptive Patterns**:
  - Convert multi-column workspaces into clean stacked flows or collapsible panels on narrow screens.
  - Wrap dense tables in horizontal scroll containers with sticky first columns or transform rows into structured mobile cards.
  - Replace persistent sidebars with accessible slide-over drawers on mobile/tablet.
- **Ergonomics & Overflow**:
  - Enforce zero unintended horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`).
  - Maintain >= `44x44px` touch target areas on mobile/touch controls.

---

## 10. Accessibility (WCAG 2.1 AA Baseline)

Craft includes usability for every person and input device:

- **Semantics First**: Use native `<button>`, `<a>`, `<nav>`, `<main>`, `<header>`, `<section>`, `<table>`, and properly associated `<label for="...">` elements. Never attach click handlers to bare `<div>` or `<span>` controls without full keyboard and role support.
- **Keyboard & Focus Management**:
  - All flows must be 100% operable via keyboard (`Tab`, `Shift+Tab`, `Enter`, `Space`, `Escape`, arrow keys where expected).
  - Provide unmistakable `:focus-visible` outlines (`>= 2px`, clear offset and >= 3:1 contrast).
  - Trap focus inside open modals/drawers and restore focus to the trigger on close.
- **Screen Readers & Motion**:
  - Add descriptive `aria-label` attributes to icon-only buttons, `aria-expanded` / `aria-controls` on toggles, and `aria-live="polite"` for status updates and toasts.
  - Respect `@media (prefers-reduced-motion: reduce)` by disabling non-essential transitions and animations.

---

## 11. Performance

High craft feels fast and responsive on every interaction:

- **Layout & Rendering**:
  - Keep DOM depth lean; avoid unnecessary wrapper `<div>` nesting.
  - Animate only compositor-friendly properties (`transform`, `opacity`). Never animate `width`, `height`, `top`, `left`, or heavy box-shadows continuously.
- **Assets & Fonts**:
  - Load only required font weights with `font-display: swap` and `<link rel="preconnect">`.
  - Set explicit `width`/`height` or `aspect-ratio` on images and media containers to eliminate Cumulative Layout Shift (CLS).
  - Use `loading="lazy"` on below-the-fold images and size assets appropriately for their rendered dimensions.
- **Framework Hygiene**:
  - Avoid expensive inline template computations, unthrottled scroll/resize listeners, or oversized third-party UI dependencies when lightweight native CSS/HTML suffices.

---

## 12. Visual Screenshot Review (Mandatory Gate)

Code inspection alone never catches visual defects. Before declaring any sample or phase complete:

1. **Run the rendered application** in a real browser environment.
2. **Capture screenshots** at minimum across:
   - Desktop (`1440x900`)
   - Mobile (`390x844`)
   - Key interactive states (open modal/drawer, active tab, hover/focus state, empty or error state).
3. **Inspect the actual screenshots critically** for:
   - Font rendering and whether intended webfonts actually loaded.
   - Text clipping, awkward line breaks, orphan words, or truncated labels.
   - Alignment drift, uneven card heights, or inconsistent padding/gutters.
   - Contrast failures on tinted backgrounds, badges, or image overlays.
   - Broken, stretched, or poorly cropped images.
   - Horizontal scrollbars or clipped fixed/sticky headers on mobile.
4. **Fix any observed visual defect** and re-capture screenshots to verify the fix.

---

## 13. Design Self-Critique Rubric

Before presenting a sample or completed phase to the user, score your own work honestly across every dimension below. If any dimension fails or feels generic, iterate before showing it:

1. **Domain Authenticity**: Does this unmistakably belong to this specific industry and product, or could you swap the logo for any random SaaS?
2. **First-Impression Hierarchy**: Within 2 seconds of looking at the screenshot, is the primary focal point, value, and next action unmistakable?
3. **Typography & Alignment**: Are heading scales decisive, body copy effortless to read, and numbers cleanly aligned (`tabular-nums`)?
4. **Color Restraint**: Does the palette feel calm, intentional, and accessible—with zero gratuitous gradients or decorative status colors?
5. **Anti-AI Slop Check**: Did we eliminate generic icon-card grids, buzzword copy, uniform rounded-box monotony, and excessive shadows?
6. **System Reusability**: Are tokens and components clean, composable, and ready to scale across the rest of the app?
7. **Responsive & Accessible Reality**: Does it work cleanly at `390px` and `1440px`, via keyboard alone, with crisp focus rings and zero overflow?

---

## 14. Sample-First Approval Workflow (Execution Protocol)

When asked to design or redesign a UI:

1. **Summarize Audit & Direction**: Briefly state the observed project setup, target industry aesthetic, typography, color tokens, and layout plan.
2. **Build One Sample Slice**: Implement only the agreed sample screen or core design-system showcase + 1 key workflow screen. Do not refactor unrelated screens yet.
3. **Verify Visually**: Run the app, capture desktop + mobile screenshots, complete the self-critique, and resolve all issues.
4. **Present for Approval**:
   - Link the created/updated files and share the key design choices (typography, palette, layout, tokens).
   - Highlight any assumptions or open design trade-offs.
   - Explicitly ask the user to review and approve the sample direction before proceeding to the remaining phases.
5. **Scale Only After Sign-Off**: Once approved, roll out the remaining modules phase by phase, verifying each phase visually and functionally.
