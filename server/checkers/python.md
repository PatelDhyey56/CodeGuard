# Python local checks

- Detect Python from `.py` files and run the locally installed Ruff checker against changed files before AI review.
- Respect project configuration such as `pyproject.toml` or `ruff.toml`.
- Give Ruff diagnostics to the AI reviewer alongside the user's selected Markdown standards.
