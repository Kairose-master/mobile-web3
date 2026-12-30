/** Terminal output language: English by default, Korean via `--lang ko` or MOBILE_WEB3_LANG=ko. */
export type CliLang = "en" | "ko";

/** `--lang` wins over MOBILE_WEB3_LANG. An unsupported `--lang` throws; an unsupported env value falls back to English. */
export function resolveLang(argv: readonly string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): CliLang {
  const i = argv.findIndex((a) => a === "--lang" || a.startsWith("--lang="));
  if (i >= 0) {
    const v = argv[i].includes("=") ? argv[i].slice("--lang=".length) : argv[i + 1];
    if (v !== "en" && v !== "ko") throw new Error(`Unsupported --lang value: ${v ?? "(missing)"} (use en or ko)`);
    return v;
  }
  return /^ko\b|^ko_/i.test(env.MOBILE_WEB3_LANG ?? "") ? "ko" : "en";
}
