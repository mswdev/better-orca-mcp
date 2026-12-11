/**
 * A queue of messages with one reader that waits for the next. The worker's message handler
 * pushes; the script's driver loop reads when it has nothing else to do.
 */
export class Inbox<Message> {
  private readonly queued: Message[] = [];
  private waiter: ((message: Message) => void) | undefined;

  /**
   * Adds a message, handing it straight to a waiting reader.
   *
   * @param message - The message.
   */
  push(message: Message): void {
    const waiter = this.waiter;
    if (waiter === undefined) {
      this.queued.push(message);
      return;
    }
    this.waiter = undefined;
    waiter(message);
  }

  /**
   * The next message, now or when it arrives. Only one reader may wait at a time.
   *
   * @returns The oldest message not yet read.
   */
  next(): Promise<Message> {
    if (this.queued.length > 0) {
      return Promise.resolve(this.queued.shift() as Message);
    }
    return new Promise((resolve) => {
      this.waiter = resolve;
    });
  }
}
