import { Response } from 'express';

/** Signal that aborts when the client goes away before the response has been sent. */
export function clientDisconnectSignal(res: Response): AbortSignal {
  const controller = new AbortController();
  res.once('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller.signal;
}
