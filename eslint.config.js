import js from '@eslint/js'
import globals from 'globals'

export default [
  {
    files: ['lib/**/*.js', 'index.js', 'test/twin*.js'],
    languageOptions: { globals: globals.node },
    rules: {
      ...js.configs.recommended.rules,
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      'no-restricted-imports': ['error', { patterns: ['**/app/**', '**/client.js'] }],
    },
  },
]
