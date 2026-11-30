# Third-party notices

Parts of Observatory are adapted from other projects. Each adapted file says so in a comment naming
the source path.

## Orca

https://github.com/stablyai/orca, used under the MIT License:

- `src/nebula/markup.ts`: the marked-up screenshot's pixel budget, one uniform scale so marks stay
  on what they point at (`src/renderer/src/components/browser-pane/annotate/capture/markup-screenshot-compose.ts`).
- `src/nebula/mermaid.ts`: the sanitizer settings for Mermaid's SVG
  (`src/renderer/src/components/editor/diagrams/mermaid-sanitize.ts`).
- `src-tauri/src/files.rs`: quick open's ranking, files opened lately first in the order they
  were opened, then the rest by match (`file-actions/quick-open/quick-open-history-ranking.ts`).

```
MIT License

Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
