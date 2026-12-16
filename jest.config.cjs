const fs = require('fs')
const path = require('path')
const { pathsToModuleNameMapper } = require('ts-jest')

const rootTsconfig = JSON.parse(fs.readFileSync(path.join(__dirname, 'tsconfig.json'), 'utf8'))
const paths = rootTsconfig.compilerOptions?.paths || {}

/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>'],
  modulePathIgnorePatterns: [
    '<rootDir>/.next/',
    '<rootDir>/.next-e2e/',
    '<rootDir>/.mvp-demo-game/',
    '<rootDir>/mvp-demo-game/',
    '<rootDir>/demos/',
    '<rootDir>/release/',
    '<rootDir>/.electron-builder/',
    '<rootDir>/.desktop-staging/',
    '<rootDir>/.cache/',
    '<rootDir>/src-tauri/',
  ],
  testMatch: ['**/__tests__/**/*.spec.ts', '**/__tests__/**/*.spec.tsx'],
  moduleNameMapper: {
    '\\.(css|less|scss)(\\?.*)?$': '<rootDir>/__tests__/mocks/style-mock.js',
    // Specific mocks before `@/*` so they win (Jest uses first matching pattern)
    '^@/constants/paths$': '<rootDir>/__tests__/mocks/constants-paths.ts',
    '.*[/\\\\]browser-local$': '<rootDir>/__tests__/mocks/browser-local.ts',
    '.*[/\\\\]edge-shared-worker-factory$': '<rootDir>/__tests__/mocks/edge-shared-worker-factory.ts',
    '.*[/\\\\]tool-embedding-worker-factory$': '<rootDir>/__tests__/mocks/tool-embedding-worker-factory.ts',
    '^shiki$': '<rootDir>/__tests__/mocks/shiki.ts',
    '^marked$': '<rootDir>/__tests__/mocks/marked.ts',
    ...pathsToModuleNameMapper(paths, { prefix: '<rootDir>/' }),
  },
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/tsconfig.jest.json',
      },
    ],
  },
  clearMocks: true,
  restoreMocks: true,
}
