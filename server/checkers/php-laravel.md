# PHP and Laravel local checks

- Detect PHP and Laravel repositories from `.php` files and repository manifests.
- Run the local PHP_CodeSniffer PSR-12 standard against changed PHP files before AI review.
- Use Laravel Pint when installed as a formatting check; never apply formatting changes during a review.
- Give checker diagnostics to the AI reviewer alongside the user's selected Markdown standards.
