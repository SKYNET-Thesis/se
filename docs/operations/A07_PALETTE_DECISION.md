# A07 / PR #162 — what was ported and what needs an owner decision

**Ported to develop (functional, no identity change):** student nav no longer has a redirect-only "Dashboard" (`/` sends a student to `/my-learning`); Tabs scroll sideways on phones instead of clipping. **Already on develop:** route-aware active navigation (`activePattern`), mobile drawer with Esc/focus trap, Dialog focus fix (onClose ref), Quizzes entries.

**Not ported — owner decision:** #162 replaces the whole palette (`index.css` tokens): teal accent `13 115 105` → Brilliant Blue `#253C96`, Deep Navy ink `#19244E`, canvas `#F4F6FA`, Ocean Water `#C4E7E5` plates, Sunset Orange/Mango non-text marks, and a `vista-nav-active` style. It changes the look of every page and role. Porting it needs a decision (keep teal, or adopt the navy/blue brand) plus a screenshot review across roles; it was not done tonight and #162 should not be merged as-is (6.9k added lines, mixed with business changes).
