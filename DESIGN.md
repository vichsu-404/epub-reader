# EPUB Reader — Design System (`DESIGN.md`)

**Aesthetic Direction: Warm Paper Study ("One Room, Two Lights")**
Inspired by cloth-bound printed books and Thoth's material palette: the reader chrome recedes into paper so prose, typography, and thought remain the sole focus.

---

## 1. Material Palette ("One Room, Two Lights")

Every surface belongs to one physical room—daylight by the window vs. desk lamp at night. Never introduce cold SaaS blues (`#2563eb`), purple/violet gradients, or pure `#000000` / harsh `#ffffff` flashes.

| Token | Daylight Paper (`day` / `sepia`) | Lamplight Night (`dark`) | Role |
| :--- | :--- | :--- | :--- |
| `--bg-primary` | `#fbf8f1` | `#1c1914` | Book page & primary ground |
| `--bg-secondary` | `#f2eee6` | `#231f19` | Recessed panes, drawer, inputs |
| `--bg-elevated` | `#fffdf8` | `#2a251e` | Popovers, dictionary card, floating controls |
| `--text-primary` | `#1f1b16` | `#e6e0d7` | Primary reading ink |
| `--text-secondary` | `#6b6255` | `#9f978c` | Translations, captions, secondary labels |
| `--text-tertiary` | `#9a9082` | `#746c62` | Hairline metadata, counters |
| `--accent` | `#2c6283` *(window sea)* | `#e3a95c` *(desk lamp)* | Single deliberate accent |
| `--border-primary` | `rgba(31, 27, 22, 0.11)` | `rgba(230, 224, 215, 0.11)` | Crisp `1px` hairlines |

### Semantic Ink Marks
- **Vocabulary (`::highlight`)**:
  - `word-new`: subtle `1.5px` dotted underline (`rgba(44, 98, 131, 0.52)` day / `rgba(227, 169, 92, 0.58)` night).
  - `word-learning`: deliberate `2px` solid warm ochre underline (`rgba(186, 102, 44, 0.78)` day / `rgba(235, 130, 82, 0.85)` night).
- **Highlights (`<mark>`)**: Muted watercolor washes—never neon markers (`yellow` amber wash, `green` sage wash, `blue` slate wash, `pink` dusty rose wash).

---

## 2. Typography & Measure

- **Bundled local fonts** (inlined WOFF2 in `src/ui/fonts/`, zero external CDN):
  - **Prose default (`serif`)**: `'Newsreader'` (`Newsreader Variable`, optical book serif) falling back to `"Iowan Old Style", Georgia, "Songti TC", "Noto Serif TC", serif`.
  - **Alternate serif (`charter`)**: `Charter, "Iowan Old Style", "Palatino Linotype", "Songti TC", serif`.
  - **UI chrome & sans (`sans`)**: `'Instrument Sans'` (`Instrument Sans Variable`) falling back to `-apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", sans-serif`.
- **Measure**: `62ch` max-width for single-column prose (`980px` max for bilingual split mode).
- **Rhythm**: Default `17px` body, `1.85` line-height, `0.95em` paragraph spacing, `font-feature-settings: "kern" 1, "liga" 1`; subtle `1.5em` first-line indent on consecutive body paragraphs in single-column mode.
- **Chapter Header**: Quiet uppercase small-caps eyebrow (`Chapter N / Total`), unbolded (`font-weight: 400`) editorial serif heading, separated by a single `1px` hairline rule.

---

## 3. Anti-AI-Slop Guardrails (Mandatory)

1. **Zero decorative emojis in UI chrome**: Never use emojis (`📚`, `📖`, `✨`, `💬`, `🖍️`, `📝`, `🔍`, `🎧`, `⭐`, `🌐`) as icons, tab prefixes, or button labels. Use unified `1.5px` stroke monochrome SVGs (`src/ui/components/Icons.tsx`) or calm typography.
2. **Progressive disclosure on the reading page**: Never stack a row of AI action buttons above prose. Keep the header ultra-minimal (`書房 / Book Title` on the left; `中英`, `Aa`, audio icon, search icon, and a quiet `伴讀` menu on the right).
3. **Hairlines and whitespace over card-soup**: Separate sections with `1px` borders and generous spacing rather than wrapping every element in bordered rounded boxes and heavy drop shadows.
4. **Restrained radii**: `6px` max on panels/buttons/covers; never overuse `rounded-2xl` or glowing gradients.
5. **Quiet editorial micro-copy**: Calm, concise Traditional Chinese without chatbot exclamation marks or hype (`書房`, `目錄`, `導覽`, `劃線`, `生字`, `翻譯本章`, `匯出筆記`).
6. **Bookshelf proportions**: Render books with authentic `2:3` vertical cover proportions, embossed serif fallback covers when no image exists, and a thin `2px` reading progress hairline.
