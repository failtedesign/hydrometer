import { JSX_CONTRACT_VERSION, jsxAdapter } from './jsx.js';

/** The contract version the React adapter was written for. */
export const REACT_CONTRACT_VERSION = JSX_CONTRACT_VERSION;

/** Counts React components in JSX and `createElement` calls. */
export const reactAdapter = jsxAdapter('react');
