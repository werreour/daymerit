import type { MessageEntity } from 'grammy/types';
import type { typingIndicator } from './typing.js';

export interface AudioSource<T> {
  downloadAudio(attachment: T): Promise<File | null>;
}

export interface MessengerClient<T> extends AudioSource<T> {
  typing(messageId: string): ReturnType<typeof typingIndicator>;
  text(body: string): Promise<void>;
  photo(png: Uint8Array, caption: string): Promise<boolean>;
  buttons(body: string, buttons: { id: string; title: string }[]): Promise<void>;
}

export interface DirectClient extends MessengerClient<string> {
  readonly textLimit: 2000 | 4096;
  readonly captionLimit: number;
  format(body: string, entities: MessageEntity[]): string;
}
