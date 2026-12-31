# Documentation tooling licenses

Licenses verified in the installed npm packages (`package.json` and the named license files). These are the direct documentation tools; transitive dependencies are pinned in `package-lock.json` and retain their own notices.

| Tool | Version | License | Installed license file |
| --- | --- | --- | --- |
| VitePress | `1.6.4` | MIT | `vitepress/LICENSE` |
| vitepress-plugin-mermaid | `2.0.17` | MIT | `vitepress-plugin-mermaid/LICENSE` |
| Mermaid | `11.17.2` | MIT | `mermaid/LICENSE` |
| TypeDoc | `0.28.20` | Apache-2.0 | `typedoc/LICENSE` |
| typedoc-plugin-markdown | `4.14.2` | MIT | `typedoc-plugin-markdown/LICENSE` |
| TypeScript | `5.9.3` | Apache-2.0 | `typescript/LICENSE.txt` |

The lockfile also overrides two transitive dependencies to patched versions:

| Dependency | Version | License | Installed license file |
| --- | --- | --- | --- |
| Vite | `6.4.6` | MIT | `vite/LICENSE.md` |
| KaTeX | `0.18.2` | MIT | `katex/LICENSE` |

TypeDoc still uses its supported minimatch 10.x dependency for the fixed, checked-in entry-point glob. The audit flags it; minimatch 11 removes an API TypeDoc calls during generation. Do not pass untrusted glob patterns to this build.

Browser verification used Playwright Core `1.61.0` (Apache-2.0 per its `package.json`) with a locally installed Chrome. Neither is a site dependency.
