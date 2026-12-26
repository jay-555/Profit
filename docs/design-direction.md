# HospitalityOS — Approved Design Direction

Status: sample direction approved, with the revisions in this document. The live sample is `/design-sample`. The Angular app is unchanged until the next sign-off.

This file records the direction that was approved, the tokens that implement it, and the layout decisions that came out of review.

## Domain

HospitalityOS is a back-of-house desk for a multi-outlet dining room (Jaipur outlets, KOTs, floor tables, GST settlement) plus a kitchen pass. The visual language is warm linen and ink for the manager desk, and a dark kitchen field for the pass. Operational screens stay high-contrast and free of decorative chrome. The one brand accent is terracotta.

## Typography

| Role | Family | Use |
|---|---|---|
| Display | Newsreader | Page titles only |
| UI | Plus Jakarta Sans | Labels, body, controls |
| Figures | JetBrains Mono, `tabular-nums` | KOTs, prices, timers, counts |

Title tracking is about `-0.02em`. Body copy stays at 14px. Micro labels are 11px, uppercase, tracking `0.06em`–`0.08em`, and used sparingly.

## Color tokens

Light desk (`design-sample/tokens.css`):

| Token | Value | Role |
|---|---|---|
| `--bg-canvas` | `#F5F2EB` | Linen field (~60%) |
| `--bg-surface` | `#FCFBF8` | Panels |
| `--bg-elevated` | `#FFFFFF` | Raised controls |
| `--bg-muted` | `#ECE7DC` | Tracks, chips |
| `--ink-primary` | `#191714` | Headings and figures |
| `--ink-secondary` | `#544E46` | Supporting copy |
| `--ink-muted` | `#726B60` | Meta, at least 4.5:1 on surface |
| `--border-hairline` | `#DFD9CC` | Structure before shadow |
| `--accent-primary` | `#B84A1A` | The only brand color |
| `--accent-hover` | `#9B3C12` | Pressed terracotta |
| `--accent-ink` | `#8C3510` | Text on the tint |

Status colors (success, warning, danger, info) are reserved for state. They are not used as decoration.

Kitchen dark set — one palette, shared by the KDS and by POS night mode (`[data-terminal-theme="dark"]` points at these variables):

| Token | Value |
|---|---|
| `--kitchen-canvas` | `#11100F` |
| `--kitchen-surface` | `#191816` |
| `--kitchen-elevated` | `#22201D` |
| `--kitchen-muted` | `#2A2723` |
| `--kitchen-ink` | `#F5F2EB` |
| `--kitchen-ink-secondary` | `#D4CBBF` |
| `--kitchen-ink-muted` | `#B7AFA3` |
| `--kitchen-border` | `#3D3832` |
| `--kitchen-warning-bg` / `--kitchen-warning-ink` | `#3F2E12` / `#FDE68A` |
| `--kitchen-ready-bg` / `--kitchen-ready-ink` | `#123224` / `#BBF7D0` |
| `--kitchen-danger-bg` / `--kitchen-danger-ink` | `#3F1717` / `#FECACA` |

Terracotta stays the bump / primary action on the dark pass, with white label text.

## Spacing, radius, elevation

- Space scale: 4, 8, 12, 16, 20, 24, 32.
- Radii: 4px, 8px, 10px. Tickets use 6px.
- Touch targets: 44px.
- Elevation is only `--shadow-popover` and `--shadow-drawer`. Panels use a 1px hairline, not a stacked shadow.
- Sidebar widths: `--sidebar-width: 244px` (full labels), `--sidebar-rail: 64px` (icons).

## Layout decisions

1. **1440px — full sidebar.** The 244px rail stays pinned, with section labels and names. The manager dashboard is an operations overview: serif title, a five-cell KPI strip, a taller hourly pace chart, tender mix, live tickets, and the kitchen summary. POS is a category rail, dish grid, and thermal ticket.

2. **1024px — pinned 64px icon rail.** Labels are hidden. Each control keeps an `aria-label`, and a tooltip appears on hover and keyboard focus. The rail does not become a drawer at this width. POS keeps its three columns in the remaining width.

3. **768px and below — slide-over drawer.** The full 244px sidebar is off-canvas, opened from the header menu button, closed with the close button, backdrop, or Escape. Focus is trapped while it is open and returns to the menu button. Closed, the drawer is `inert`.

4. **Hourly chart.** The pace chart is slightly taller than the first approved sample (bar area 212px, track 160px) so the lunch peak reads without pushing the ticket table off a 1440×900 screen entirely.

5. **KDS is part of the sample.** Dark kitchen mode, same kitchen tokens. At 1440px and 1024px the board is three pass columns — New, Preparing, Ready — plus an 86 list. Bump moves a ticket along the pass. Restore puts an 86’d dish back on the menu. Below 900px the columns stack so 768px and 390px do not overflow.

## Design rules

- Newsreader is the page title on the sign-in screen and the operations dashboard only. Every other desk title stays in Plus Jakarta Sans.
- Plan cards stay equal columns, and the current plan is marked on its card.
- Demonstration figures on Billing and the platform desk stay labelled as demonstration. They are not sums from this outlet's book.
- A staff PIN lives in one field, `StaffUser.pin`. Do not copy it into another store, a toast, or a log. When a backend exists, hash the PIN server-side before it is stored. The browser copy is only the demonstration stand-in.

## Sample scope

Included: tokens, app shell, manager dashboard, POS terminal, kitchen display.

Present in the rail but not built: Active Tickets, Floor & Tables, Menu, Pantry, Guest CRM, Reports, Hotel PMS. Those buttons explain that they are outside this slice.

## Files

- `design-sample/tokens.css`
- `design-sample/styles.css`
- `design-sample/app.js`
- `design-sample/index.html`
