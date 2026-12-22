const eslint = require('@eslint/js')
const tseslint = require('typescript-eslint')
const figmaPlugin = require('@figma/eslint-plugin-figma-plugins')

module.exports = tseslint.config(
  eslint.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.json', './tsconfig.ui.json'],
        tsconfigRootDir: __dirname,
      },
    },
    plugins: {
      '@figma/figma-plugins': figmaPlugin,
    },
    rules: {
      ...figmaPlugin.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },
  {
    files: ['src/ui.ts', 'src/validate.ts'],
    languageOptions: {
      globals: {
        window: 'readonly',
        document: 'readonly',
        parent: 'readonly',
        fetch: 'readonly',
        Path2D: 'readonly',
        ImageData: 'readonly',
        MessageEvent: 'readonly',
        HTMLButtonElement: 'readonly',
        HTMLDivElement: 'readonly',
        HTMLParagraphElement: 'readonly',
        setTimeout: 'readonly',
        requestAnimationFrame: 'readonly',
        AbortController: 'readonly',
        clearTimeout: 'readonly',
        HTMLElement: 'readonly',
        HTMLInputElement: 'readonly',
        HTMLLabelElement: 'readonly',
        KeyboardEvent: 'readonly',
      },
    },
  },
  {
    ignores: ['code.js', 'ui.html', 'dist', 'eslint.config.js', 'scripts/**'],
  },
)
