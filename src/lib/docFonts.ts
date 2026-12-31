/**
 * Fonts for documents. The familiar Office fonts can't be bundled, so each one is served by
 * an open font made with the same letter widths (Arimo for Arial, Carlito for Calibri and so
 * on). Text then wraps the same on every computer, in the PDF and in Word.
 * Font files are only downloaded when a document uses them.
 */
import courierRegular from '../assets/fonts/CourierPrime-Regular.ttf?no-inline'
import courierBold from '../assets/fonts/CourierPrime-Bold.ttf?no-inline'
import courierItalic from '../assets/fonts/CourierPrime-Italic.ttf?no-inline'
import courierBoldItalic from '../assets/fonts/CourierPrime-BoldItalic.ttf?no-inline'

const files = import.meta.glob<string>(
  '/node_modules/@expo-google-fonts/{arimo,tinos,cousine,carlito,caladea,gelasio,roboto,open-sans,lora,eb-garamond,playfair-display,montserrat}/{400Regular,700Bold,400Regular_Italic,700Bold_Italic}/*.ttf',
  { query: '?no-inline', import: 'default', eager: true },
)

export type FontStyle = 'normal' | 'bold' | 'italic' | 'bolditalic'

const DIRS: Record<FontStyle, string> = { normal: '400Regular', bold: '700Bold', italic: '400Regular_Italic', bolditalic: '700Bold_Italic' }

function family(pkg: string): Record<FontStyle, string> {
  const at = (dir: string) => files[Object.keys(files).find((k) => k.includes(`/${pkg}/${dir}/`))!]
  return { normal: at(DIRS.normal), bold: at(DIRS.bold), italic: at(DIRS.italic), bolditalic: at(DIRS.bolditalic) }
}

export interface DocFont {
  name: string
  kind: 'sans' | 'serif' | 'mono'
  urls: Record<FontStyle, string>
}

export const DOC_FONTS: DocFont[] = [
  { name: 'Arial', kind: 'sans', urls: family('arimo') },
  { name: 'Calibri', kind: 'sans', urls: family('carlito') },
  { name: 'Cambria', kind: 'serif', urls: family('caladea') },
  { name: 'Courier New', kind: 'mono', urls: family('cousine') },
  { name: 'Courier Prime', kind: 'mono', urls: { normal: courierRegular, bold: courierBold, italic: courierItalic, bolditalic: courierBoldItalic } },
  { name: 'Garamond', kind: 'serif', urls: family('eb-garamond') },
  { name: 'Georgia', kind: 'serif', urls: family('gelasio') },
  { name: 'Lora', kind: 'serif', urls: family('lora') },
  { name: 'Montserrat', kind: 'sans', urls: family('montserrat') },
  { name: 'Open Sans', kind: 'sans', urls: family('open-sans') },
  { name: 'Playfair Display', kind: 'serif', urls: family('playfair-display') },
  { name: 'Roboto', kind: 'sans', urls: family('roboto') },
  { name: 'Times New Roman', kind: 'serif', urls: family('tinos') },
]

const namesIn = (css: string) => css.split(',').map((f) => f.trim().replace(/^["']|["']$/g, ''))

/** The document font a CSS font-family shows as, or null for a font we don't have. */
export function knownFont(css: string): DocFont | null {
  for (const n of namesIn(css)) {
    const f = DOC_FONTS.find((x) => x.name.toLowerCase() === n.toLowerCase())
    if (f) return f
  }
  return null
}

/** Same, falling back to the closest kind of font (pasted text can use any font). */
export function closestFont(css: string): DocFont {
  const known = knownFont(css)
  if (known) return known
  const pick = (name: string) => DOC_FONTS.find((f) => f.name === name)!
  if (/mono|courier|consol|menlo/i.test(css)) return pick('Courier New')
  if (/sans/i.test(css)) return pick('Arial')
  return /serif|times|roman|garamond|palatino|book/i.test(css) ? pick('Times New Roman') : pick('Arial')
}

let users = 0
let sheet: HTMLStyleElement | null = null

/**
 * Make the document fonts available to the page. Returns a function that takes them away
 * again, so names like Arial mean this computer's own font everywhere else in the app.
 */
export function loadDocFontFaces(): () => void {
  users++
  if (!sheet) {
    sheet = document.createElement('style')
    sheet.textContent = DOC_FONTS.filter((f) => f.name !== 'Courier Prime')
      .flatMap((f) =>
        (Object.keys(f.urls) as FontStyle[]).map(
          (s) =>
            `@font-face{font-family:"${f.name}";src:url("${f.urls[s]}") format("truetype");font-weight:${s.startsWith('bold') ? 700 : 400};font-style:${s.endsWith('italic') ? 'italic' : 'normal'};font-display:swap}`,
        ),
      )
      .join('\n')
    document.head.appendChild(sheet)
  }
  let done = false
  return () => {
    if (done) return
    done = true
    if (--users === 0) {
      sheet?.remove()
      sheet = null
    }
  }
}
