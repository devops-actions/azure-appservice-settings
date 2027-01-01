module.exports = {
    clearMocks: true,
    moduleFileExtensions: ['js', 'ts'],
    testEnvironment: 'node',
    testMatch: ['**/*.test.ts'],
    resolver: './jest.resolver.js',
    transform: {
      '^.+\\.ts$': '@swc/jest',
      '[\\\\/]node_modules[\\\\/]@actions[\\\\/].+\\.js$': '@swc/jest'
    },
    transformIgnorePatterns: ['[\\\\/]node_modules[\\\\/](?!@actions[\\\\/])'],
    verbose: true
  }
