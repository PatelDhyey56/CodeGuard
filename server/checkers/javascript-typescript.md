# JavaScript and TypeScript local checks

- Detect JavaScript, TypeScript, JSX, and TSX from repository file extensions.
- Run CodeGuard's locally installed ESLint with its managed baseline configuration against changed source files before AI review; repository configuration files are not executed.
- Treat ESLint diagnostics as evidence, and have the AI reviewer compare them with the repository's existing patterns and the user's Markdown standards.
- Give the AI reviewer both the diagnostic and the user's selected Markdown standards so it can check context and avoid duplicate findings.
