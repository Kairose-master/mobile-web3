import { readFileSync, writeFileSync } from 'node:fs'

const landing = new URL('../site/api/index.md', import.meta.url)
const markdown = readFileSync(landing, 'utf8')

// Remove the TypeDoc banner only when it repeats the landing page's H1.
const trimmed = markdown.replace(/^\*\*([^\r\n]+)\*\*\r?\n\r?\n\*\*\*\r?\n\r?\n(?=# \1\r?$)/m, '')
if (trimmed !== markdown) writeFileSync(landing, trimmed)
