import nodemailer from 'nodemailer';

/**
 * @param {object} config
 */
export function createMailer(config) {
  if (config.NODE_ENV === 'test' && !config.SMTP_USER) {
    return createFakeMailer();
  }

  const transporter = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT || 587,
    secure: config.SMTP_PORT === 465,
    auth: config.SMTP_USER
      ? { user: config.SMTP_USER, pass: config.SMTP_PASS }
      : undefined,
  });

  return {
    /**
     * @param {{ to: string, subject: string, text: string }} msg
     */
    async sendMail(msg) {
      await transporter.sendMail({
        from: config.SMTP_FROM,
        to: msg.to,
        subject: msg.subject,
        text: msg.text,
      });
    },
  };
}

export function createFakeMailer() {
  /** @type {object[]} */
  const sent = [];
  return {
    sent,
    async sendMail(msg) {
      sent.push(msg);
    },
  };
}
