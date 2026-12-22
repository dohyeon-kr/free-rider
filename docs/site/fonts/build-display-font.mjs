// Rebuild the landing display font after editing a `display` string in landing-copy.mjs.
//   npm install --no-save subset-font
//   node fonts/build-display-font.mjs path/to/BlackHanSans-Regular.ttf
import { readFile, writeFile } from 'node:fs/promises'
import subsetFont from 'subset-font'
import { displayCharacters } from '../.vitepress/theme/components/landing-copy.mjs'

const source = process.argv[2]
if (!source) throw new Error('Pass the path to BlackHanSans-Regular.ttf.')
const characters = displayCharacters()
const font = await subsetFont(await readFile(source), characters, { targetFormat: 'woff2' })
await writeFile(new URL('../public/fonts/black-han-sans-display.woff2', import.meta.url), font)
await writeFile(new URL('./display-characters.txt', import.meta.url), characters + '\n')
console.log(`${characters.length} characters, ${font.length} bytes`)
