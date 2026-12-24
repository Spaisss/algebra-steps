# Algebra step by step

[Русский](README.md) | English

**[Open the demo](https://spaisss.github.io/algebra-steps/)**

> **About authorship.** The idea, the requirements and the testing of the site are mine. The code, tests and texts were written by AI (Claude) at my request. I am still learning to program.

Solves calculations and equations and studies functions, showing every step with animation. It runs entirely in the browser, with no server. The interface is available in Russian and English.

## Calculate

Calculations (`2+3*4^2`) and simplification (`2(x+3)-x`).

![The site works out 2+3·4² step by step](docs/calc-en.gif)

## Equation

Solves for the variable you choose. Under "Use my own actions" you can enter a chain such as `mul(2) >> sub(6)`. The commands are `Solve`, `add`, `sub`, `mul`, `div`, `pow`, `root` and `swap`, plus `.left()` and `.right()`.

![The site solves 2x+3=x+7 step by step](docs/equation-en.gif)

## Functions

Up to four graphs on top of each other, `f′` and `f″`, a movable tangent, and zeros, extrema and inflection points solved step by step. Understands `sin cos tan ln exp sqrt abs e pi`.

![A tangent slides along the graph and draws the derivative, then the extrema are shown](docs/function-en.gif)

When there is no exact formula, points are found numerically on [−20, 20] and marked as approximate.

## Running it

The easiest way is to download the ready-made [algebra-steps.html](algebra-steps.html) ("Download raw file" button) and double-click it. For development you need Node.js:

    npm install
    npm run dev                       # the address appears in the console
    npm test
    npx vite build --mode single      # one file: dist-single/index.html

## How it is built

- `src/engine`: expression tree, parser, rules, solver, derivatives (`diff.ts`) and function analysis (`analyze.ts`). Every symbol keeps a permanent id, which the animation relies on.
- `src/ui`: tabs, graph (`Graph.tsx`), player and the transition between steps (`flip.ts`).
- `src/i18n.ts`: `tr('по-русски', 'in English')`.

## License

[MIT](LICENSE). Licenses of the bundled libraries: [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt).
