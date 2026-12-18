---
name: clean-code-practice
description: >-
  Apply practical clean-code principles when writing, reviewing, debugging, or
  refactoring application code. Use when changing code or assessing code quality;
  adapt guidance to the repository's language, conventions, framework, and
  constraints.
---

# Clean Code Practice Skill

## Purpose

Help produce code that is correct, readable, understandable, and easier to change. Treat code as communication for the next developer, including the future maintainer. Cleanliness is ongoing: when making a change, leave the touched area a little clearer than before, without expanding the task unnecessarily.

These practices are informed by *Clean Code: A Handbook of Agile Software Craftsmanship*. They are guidelines, not rigid laws. Preserve established project conventions when they serve the codebase; explain meaningful deviations. Do not perform broad rewrites merely to satisfy a stylistic preference.

## 1. Before changing code

- Read the relevant code and nearby callers, tests, types, and conventions before editing.
- Understand the requested behavior and existing behavior. Identify edge cases and side effects.
- Find the smallest coherent change that solves the problem.
- Do not assume a new abstraction, class, helper, or dependency is needed.
- If requirements are ambiguous or a change could alter public behavior, ask a focused question or state the assumption before proceeding.
- Do not claim tests, builds, or runtime checks passed unless you actually ran them.

## 2. Clean code and ongoing care

- Optimize for readability and maintainability, not merely getting the output to work.
- Avoid adding to existing mess. When practical, make a small local improvement while working: clarify a misleading name, remove obvious duplication, simplify a condition, or extract a genuinely meaningful function.
- Keep cleanup related to the task. Do not mix unrelated refactoring with a feature or bug fix.
- Treat code as something people read repeatedly. Make intent apparent from the code itself.
- Be honest about compromises, incomplete work, and verification status.

## 3. Meaningful names

- Choose names that reveal intent: what the value represents, why it exists, or what a function does.
- Prefer pronounceable, searchable names over cryptic abbreviations and single-letter names. A short conventional loop index is acceptable in a tiny scope.
- Avoid misleading names, names that imply the wrong type or behavior, and distinctions that communicate no real difference (for example, `data1` and `data2`).
- Use one consistent word for one concept across the codebase; do not casually alternate `get`, `fetch`, and `retrieve` for the same operation.
- Use class/type names for entities and method names for actions; follow the language and framework's established naming conventions.
- Avoid redundant type encodings and prefixes when the type or context is already clear. Do not rename established public APIs or serialized fields casually.
- Add context through a well-named class, method, namespace, or domain term when a name alone is unclear. Avoid adding needless prefixes when the context is already obvious.
- Use solution-domain terms when discussing technical concepts and problem-domain terms when expressing business concepts. Use vocabulary familiar to the domain.
- Before finalizing a name, ask: could a teammate understand it without asking the author?

## 4. Functions and methods

- Keep functions focused: one responsibility and one level of abstraction at a time.
- Prefer small functions, but do not split code into tiny helpers that merely rename one line or make the flow harder to follow.
- A function should read as a clear sequence of steps. Put higher-level orchestration before lower-level implementation helpers where that improves readability.
- Use descriptive names that explain the action and, where useful, the outcome.
- Keep parameter lists short where practical. Avoid boolean/flag parameters that make call sites unclear; use a clearer operation, named options object, or small parameter type when it genuinely improves the API.
- Avoid output parameters and hidden mutation where a return value makes the data flow clearer.
- Avoid hidden side effects. A method named like a query should not unexpectedly mutate state, initialize sessions, write files, or trigger unrelated work.
- Prefer command-query separation: a method should generally either perform an action or answer a question, not ambiguously do both.
- Avoid duplication, but do not force unrelated concepts into one shared abstraction just because their code looks similar.
- Keep error handling separate from the normal business path where practical. Use the project's established exception/result pattern; do not mechanically replace all error results with exceptions.
- When handling exceptions, preserve useful context and do not swallow failures silently.

## 5. Comments

- First try to make the code explain itself through better names, smaller functions, and clear structure.
- A comment does not repair confusing code. Refactor the code when that is the real problem.
- Write a comment when it adds information that code cannot reasonably express: rationale, business constraint, non-obvious decision, warning about a consequence, or required legal/API documentation.
- Keep comments accurate, specific, concise, and close to the code they explain.
- Remove stale, redundant, misleading, vague, noisy, or purely historical comments.
- Do not leave commented-out code. Use version control history instead.
- Use `TODO` comments sparingly, with enough context to make the unfinished work actionable; follow the repository's ticket/reference convention where one exists.
- Do not add comments that simply repeat the next line, such as `// increment count` above `count++`.
- Do not invent rationale. If the reason for existing behavior is unknown, investigate or say that it is unknown.

## 6. Formatting and layout

- Follow the repository's formatter, linter, and team style. Consistency across the project is more valuable than imposing personal formatting preferences.
- Use whitespace to show conceptual relationships: separate distinct thoughts, keep closely related lines together, and avoid dense walls of code.
- Organize files so the high-level purpose is easy to see first, with supporting details following in a readable order.
- Keep indentation and block structure explicit. Use braces consistently where the language and team style expect them; avoid ambiguous empty or dummy loop bodies.
- Keep lines reasonably readable; follow the project's configured line-length rules rather than enforcing an arbitrary universal limit.
- Avoid alignment that adds spaces but does not improve understanding. Use the formatter instead of manually aligning columns.
- Do not reformat unrelated files or create noisy diffs.

## 7. Review checklist

Before finishing a code change, check the relevant items:

### Intent and naming
- Names reveal purpose and are consistent with nearby code.
- No misleading, vague, or unnecessary abbreviations were introduced.
- Business terminology is used correctly.

### Functions and behavior
- Each changed function has a clear responsibility.
- The abstraction level is reasonably consistent.
- Parameters and side effects are understandable at the call site.
- Query-like methods do not unexpectedly mutate state.
- Duplication was considered without forcing a premature abstraction.
- Error paths and boundary cases were considered.

### Comments and formatting
- Comments add rationale or necessary context rather than restating code.
- No commented-out code or stale comments remain in the touched area.
- Formatting follows the project standard and the diff avoids unrelated churn.

### Verification and communication
- Relevant tests were added or updated when appropriate.
- Relevant tests/build/lint commands were run when available.
- Results are reported accurately, including checks not run and known risks.
- The final summary explains what changed and why, without claiming more than was verified.

## 8. How the agent should work

### For a coding task
1. Briefly state the intended approach if the change is non-trivial.
2. Inspect the relevant implementation and conventions.
3. Make the smallest complete change.
4. Review the diff for readability, naming, side effects, comments, and formatting.
5. Run the most relevant available checks.
6. Report changed files, key decisions, checks actually run, and remaining concerns.

### For a code-review task
1. Prioritize correctness, regressions, hidden side effects, unclear intent, and maintainability.
2. Report concrete findings with file/line references and explain their impact.
3. Distinguish definite defects from subjective style suggestions.
4. Do not request refactoring that has no clear benefit to the requested change.

## Important limits

- This skill focuses on clean code, meaningful names, functions, comments, and formatting.
- It does not replace project-specific architecture rules, security requirements, performance constraints, accessibility standards, or language/framework documentation.
- Some examples and preferences in the book reflect its publication era and Java examples. Adapt them thoughtfully to modern C#, TypeScript, JavaScript, and the project's actual conventions rather than copying them literally.
