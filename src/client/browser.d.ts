interface Window {
  Telegram?: { WebApp?: { HapticFeedback?: { impactOccurred: (style: 'light') => void } } };
}
interface Navigator {
  userAgentData?: { platform: string };
}
