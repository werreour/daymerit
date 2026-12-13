// Fingerprinted setup walkthrough videos and posters for the assistant connect guide.
export interface ConnectChapter {
  readonly label: string;
  readonly start: number;
  readonly stepIndex: number;
}

export interface ConnectVideoMedia {
  readonly source: string;
  readonly poster: string;
  readonly duration: number;
  readonly chapters: readonly ConnectChapter[];
}

export const connectMedia = {
  chatgpt: {
    source: '/connect-media/chatgpt-bc22655f0beccf25.mp4',
    poster: '/connect-media/chatgpt-poster-f2352279a216b844.webp',
    duration: 58.8,
    chapters: [
      { label: 'Add app', start: 0, stepIndex: 0 },
      { label: 'Paste URL', start: 6, stepIndex: 1 },
      { label: 'Approve', start: 19.7, stepIndex: 2 },
      { label: 'Try it', start: 26, stepIndex: 3 },
    ],
  },
  grok: {
    source: '/connect-media/grok-db3eba968a42e652.mp4',
    poster: '/connect-media/grok-poster-4368e53defff3c69.webp',
    duration: 54.3,
    chapters: [
      { label: 'Add app', start: 0, stepIndex: 0 },
      { label: 'Paste URL', start: 7, stepIndex: 1 },
      { label: 'Approve', start: 15.2, stepIndex: 2 },
      { label: 'Try it', start: 21, stepIndex: 3 },
    ],
  },
  claude: {
    source: '/connect-media/claude-bddc7cb5399d50dc.mp4',
    poster: '/connect-media/claude-poster-1c2452a8d6af0aa8.webp',
    duration: 50.8,
    chapters: [
      { label: 'Add app', start: 0, stepIndex: 0 },
      { label: 'Paste URL', start: 6.9, stepIndex: 1 },
      { label: 'Approve', start: 15.8, stepIndex: 2 },
      { label: 'Try it', start: 21.6, stepIndex: 3 },
    ],
  },
} as const satisfies Record<'chatgpt' | 'grok' | 'claude', ConnectVideoMedia>;

export const siriPosters = {
  ios: '/connect-media/siri-ios-poster-22da5ad9883458e3.webp',
  mac: '/connect-media/siri-mac-poster-e2831f3727852d44.webp',
} as const satisfies Record<'ios' | 'mac', string>;

export const siriSetupExample = '/connect-media/siri-setup-04ab5a756a52c2b0.webp';

export const siriWalkthrough = {
  source: '/connect-media/siri-ios-bd92259d3fa0b5bc.mp4',
  poster: siriPosters.ios,
  duration: 46,
  chapters: [
    { label: 'Set up', start: 0, stepIndex: 0 },
    { label: 'Rename', start: 22.5, stepIndex: 1 },
    { label: 'Try it', start: 35, stepIndex: 2 },
  ],
} as const satisfies ConnectVideoMedia;
