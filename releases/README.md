# Release notes

One file per release: `<version>.md`. The same file feeds the "What's new" modal, the `/updates` page and the newsletter draft, so nobody writes notes twice (#1950).

```
---
version: 0.7.1
name: Auto-apply for everyone      # 2 to 4 words, the benefit
date: 2026-12-04                   # the day it reaches prod; a later date keeps it hidden
kind: minor                        # minor opens the modal once; major goes out by email and never opens it
---
- Up to 3 lines. Plain words, what the person can now do.
- One line may end with a link. [Show me](/apply)
```

The build fails on: more than 3 lines, more than one Show me, a name over 4 words, a missing field, or a version that does not match the file name.
