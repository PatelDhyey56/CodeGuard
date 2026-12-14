# C# and Unity local checks

- Detect C# from `.cs` files and identify Unity projects from `ProjectSettings/ProjectVersion.txt`, `Assets/`, and `Packages/manifest.json`.
- When a solution or project file and the .NET SDK are available, run `dotnet format --verify-no-changes` on changed C# files before AI review.
- Do not rewrite files during review; give any diagnostics to the AI reviewer alongside the user's selected Markdown standards.
- If the required SDK or project file is missing, report that the local checker was skipped rather than treating the project as clean.
