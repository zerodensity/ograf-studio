export const defaultStudioPort: number;

export function runTransport(action: 'next' | 'previous' | 'out', port?: number): Promise<void>;
