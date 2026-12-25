import { jsxAdapter } from './jsx.js';

/**
 * Counts React Native components as React's are counted, leaving out React Native's own components
 * such as `View` and `Text`, and noting the platform of `.ios.`, `.android.`, `.native.` and `.web.` files.
 */
export const reactNativeAdapter = jsxAdapter('react-native', { ownPackage: 'react-native', filePlatforms: true });
