import type { SendPostMortemResendRequest } from '@zeromttr/contracts';

export type PostMortemNotification = SendPostMortemResendRequest;

export interface NotificationReceipt {
  id: string;
  delivered: boolean;
}

export interface NotifierPort {
  sendPostMortem(req: PostMortemNotification): Promise<NotificationReceipt>;
}
