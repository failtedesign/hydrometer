// A small extension for the extension contract's conformance tests. It holds no Pro code.
export default function testExtension(api) {
  return {
    name: 'test-extension',
    extensionContract: globalThis.TEST_EXTENSION_CONTRACT ?? '1.0.0',
    flags: {
      scan: [
        { name: '--colors', value: 'file', help: 'A test flag with a value.' },
        { name: '--loud', help: 'A test flag without a value.' },
      ],
    },
    helpersSeen: Object.keys(api).sort(),
  };
}
