# Screenwriter: project structure and build plan

## Stack
- React 19 + TypeScript + Vite
- Tailwind CSS v4
- TipTap 3 (ProseMirror) for the screenplay editor
- jsPDF for PDF export, with Courier Prime embedded
- Offline-first persistence in `localStorage` (behind `src/lib/storage.ts`, so a cloud sync layer can slot in later)
- Hosting target: Cloudflare (static assets on Workers/Pages; D1 or KV for optional sync later)

## Folder layout
```
src/
  App.tsx                 App shell: top bar, sidebars, status bar, modals, autosave
  index.css               Themes (light, dark, sepia), paper + screenplay element styles
  assets/fonts/           Courier Prime (regular, bold, italic, bold italic)
  editor/
    ScreenplayBlock.ts    The single block node (attr: element type), Enter/Tab flow, shortcuts, smart typing
    suggestions.ts        INT./EXT. + location + time-of-day and character-name autocomplete
    decorations.ts        Live page breaks, scene numbers, automatic character colors
    bridge.ts             Settings shared between React and the editor plugins
  lib/
    types.ts              Element specs (margins, widths, spacing), palettes, script model
    layout.ts             Word wrap + pagination engine shared by the editor and the PDF
    docModel.ts           Editor doc <-> blocks, cast detection, name matching, color baking
    fountain.ts           Fountain import/export (title page, emphasis, forced elements)
    pdf.ts                PDF renderer (title page, page numbers, MORE/CONT'D, colors or clean)
    storage.ts            Scripts, preferences, daily goal baseline
    sample.ts             Sample script and blank template
  components/             FloatingToolbar, CastPanel, SceneNavigator, SuggestionMenu, Productivity, Modals, Popover
docs/ROADMAP.md           This file
```

## Phase 1 (built)
- Screenplay elements: Scene Heading, Action, Character, Parenthetical, Dialogue, Transition, Shot, with industry margins in Courier Prime 12pt
- Keyboard flow: Enter advances (Character to Dialogue, Scene to Action...), Enter on an empty line switches element, Tab / Shift+Tab cycle, Ctrl/Cmd+1-7 and Alt+1-7 set elements (4 is Dialogue, 5 is Parenthetical), "(" starts a parenthetical, typing "int." makes a scene heading
- Autocomplete for INT./EXT., known locations, times of day, and existing cast names
- Live pagination (54 lines per page) with (MORE) / (CONT'D) dialogue splits, scene headings kept with what follows, page numbers
- Scene Navigator with page and length in eighths, click to jump, drag to reorder; optional scene numbers
- Focus mode, writing sprint timer, daily page goal
- Floating selection toolbar: bold, italic, underline, 8 text colors, 6 highlighters, resets
- Cast panel: auto-detected characters, per-character text color and highlight, named groups (saved with the script), multi-select to change colors, emoji and group in bulk, "Auto-Color Character Names" toggle, optional coloring inside action and dialogue, "Print/Export Clean" toggle
- Export: PDF (title page, scene numbers, colored or clean) and Fountain; Import: Fountain
- Light, dark and sepia themes; multiple scripts saved on the device

## Phase 2 (built)
- Beat Board view and Split view: index cards with title, synopsis and storyline tag, grouped by act; drag and drop between acts; "Cards from scenes"; optional "Reorder script with cards"; scene moves in the navigator re-sort linked cards
- The Stash: stash a selection (toolbar) or a whole scene (navigator); titled, editable snippets; drag back onto the page or put back at the cursor
- Story Notes: Characters, Locations, General tabs, with one-click notes for cast and locations found in the script
- Smart paste: screenplay text copied from Arc Studio, Final Draft, WriterDuet, Celtx, Google Docs, PDFs or Fountain keeps its elements
- Stable scene ids (block attr `sid`) so cards and stash items can refer to scenes
- Sidebars float over the page on narrow windows and in Split view

## Phase 3 (built)
- Drafts & snapshots (Tools menu): named snapshots in IndexedDB, one automatic snapshot per day, side-by-side diff, restore single lines or a whole draft
- Script insights: pages, runtime, scenes, speaking roles, words, dialogue share, who speaks the most, scene lengths
- Breakdown tagging: select text > Tag > Cast/Props/Wardrobe/VFX/Locations; Scene breakdown table with CSV download (speaking characters are added to Cast automatically)
- Table read: Web Speech API, narrator plus a distinct voice (or pitch) per character, voice picker, speed, starts at the cursor
- Anchored comments: select text > Comment; threads in the right margin beside their text; reply, resolve, delete
- Final Draft (.fdx) import and export (also the way to move scripts to and from Arc Studio)
- Google Drive backup and restore (drive.file scope; needs a Google OAuth client ID, set up once in the app)
- Dual Dialogue element (Ctrl/Cmd+8, element menu, right-click > Change element): two characters speaking at the same time, side by side. Choosing it on an empty line makes an empty pair to type into (Enter moves left name, left dialogue, right name, right dialogue); inside a speech it adds the other side; choosing it again turns it back into two speeches. Stored as the `dual` attr on the second cue; side by side in the editor, PDF, Fountain (`^`) and Final Draft (`DualDialogue`); kept on one page; unrelated to the automatic (CONT'D)

## Later
- Cloud sync and accounts (Cloudflare D1/KV, or Supabase)
- Revision colors/marks, title page templates
