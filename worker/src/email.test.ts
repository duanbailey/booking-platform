import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { SesEmailSender } from './email';
import { loadConfig } from './config';

// T23: the SES adapter behind the EmailSender interface (ADR 0007). The From address comes from config.
describe('SES email sender', () => {
  it('sends a simple text and HTML email from the configured address and returns the message ID', async () => {
    const commands: SendEmailCommand[] = [];
    const client = {
      send: async (command: SendEmailCommand) => {
        commands.push(command);
        return { MessageId: 'ses-1', $metadata: {} };
      },
    };
    const sender = new SesEmailSender(client, 'Bookings <bookings@example.test>');

    const id = await sender.send({ to: 'ann@example.test', subject: 'Hi', text: 'Plain', html: '<p>Rich</p>' });

    expect(id).toBe('ses-1');
    expect(commands[0].input).toEqual({
      FromEmailAddress: 'Bookings <bookings@example.test>',
      Destination: { ToAddresses: ['ann@example.test'] },
      Content: {
        Simple: {
          Subject: { Data: 'Hi', Charset: 'UTF-8' },
          Body: { Text: { Data: 'Plain', Charset: 'UTF-8' }, Html: { Data: '<p>Rich</p>', Charset: 'UTF-8' } },
        },
      },
    });
  });

  it('leaves out the HTML part when there is none', async () => {
    const commands: SendEmailCommand[] = [];
    const sender = new SesEmailSender(
      {
        send: async (c: SendEmailCommand) => {
          commands.push(c);
          return { MessageId: 'x', $metadata: {} };
        },
      },
      'a@example.test',
    );

    await sender.send({ to: 'b@example.test', subject: 's', text: 't' });

    expect(commands[0].input.Content?.Simple?.Body).toEqual({ Text: { Data: 't', Charset: 'UTF-8' } });
  });

  it('fails when SES returns no message ID', async () => {
    const sender = new SesEmailSender({ send: async () => ({ $metadata: {} }) }, 'a@example.test');

    await expect(sender.send({ to: 'b@example.test', subject: 's', text: 't' })).rejects.toThrow('no MessageId');
  });

  // ADR 0007: a small real-AWS suite, skipped unless configured (run with BOOKING_TEST_SES_FROM and
  // BOOKING_TEST_SES_TO set to verified sandbox addresses and AWS credentials in the environment).
  const realSes = process.env.BOOKING_TEST_SES_FROM && process.env.BOOKING_TEST_SES_TO ? it : it.skip;
  realSes('[RealAws] sends through SES', async () => {
    const sender = new SesEmailSender(new SESv2Client({}), process.env.BOOKING_TEST_SES_FROM!);
    const id = await sender.send({
      to: process.env.BOOKING_TEST_SES_TO!,
      subject: 'Booking platform real-AWS test',
      text: 'Test email (ADR 0007).',
    });
    expect(id).toBeTruthy();
  });
});

describe('config', () => {
  const complete = {
    DB_HOST: 'db',
    DB_PORT: '3306',
    DB_USER: 'worker',
    DB_PASSWORD: 'pw',
    DB_NAME: 'booking',
    EMAIL_FROM: 'bookings@example.test',
    REMINDER_GROUP: 'booking-reminders',
    REMINDER_TARGET_ARN: 'arn:aws:sqs:eu-west-2:123456789012:events.fifo',
    REMINDER_ROLE_ARN: 'arn:aws:iam::123456789012:role/scheduler-send',
    REMINDER_DLQ_ARN: 'arn:aws:sqs:eu-west-2:123456789012:reminders-dlq',
    APP_BASE_URL: 'https://app.example.test/',
    APP_NAME: 'Bookly',
  };

  it('reads the database, From address and reminder settings from the environment (T25)', () => {
    expect(loadConfig(complete)).toEqual({
      database: { host: 'db', port: 3306, user: 'worker', password: 'pw', database: 'booking' },
      emailFrom: 'bookings@example.test',
      reminders: {
        groupName: 'booking-reminders',
        targetArn: 'arn:aws:sqs:eu-west-2:123456789012:events.fifo',
        roleArn: 'arn:aws:iam::123456789012:role/scheduler-send',
        deadLetterArn: 'arn:aws:sqs:eu-west-2:123456789012:reminders-dlq', // T27b
      },
      app: { baseUrl: 'https://app.example.test', name: 'Bookly' }, // T26: no trailing slash, so links join cleanly
    });
  });

  it('takes the database password from Secrets Manager instead when DB_PASSWORD_SECRET_ARN is set (T27b)', () => {
    const arn = 'arn:aws:secretsmanager:us-east-2:123456789012:secret:worker-db';
    const config = loadConfig({ ...complete, DB_PASSWORD: undefined, DB_PASSWORD_SECRET_ARN: arn });

    expect(config.database).toEqual({
      host: 'db',
      port: 3306,
      user: 'worker',
      passwordSecretArn: arn,
      database: 'booking',
    });
  });

  it('needs exactly one of DB_PASSWORD and DB_PASSWORD_SECRET_ARN (T27b)', () => {
    expect(() => loadConfig({ ...complete, DB_PASSWORD: undefined })).toThrow('DB_PASSWORD or DB_PASSWORD_SECRET_ARN');
    expect(() => loadConfig({ ...complete, DB_PASSWORD_SECRET_ARN: 'arn:x' })).toThrow(
      'only one of DB_PASSWORD and DB_PASSWORD_SECRET_ARN',
    );
  });

  it('requires the reminder dead-letter queue (T27b)', () => {
    expect(() => loadConfig({ ...complete, REMINDER_DLQ_ARN: undefined })).toThrow('REMINDER_DLQ_ARN');
  });

  it('requires the app settings (T26)', () => {
    expect(() => loadConfig({ ...complete, APP_BASE_URL: undefined, APP_NAME: '' })).toThrow('APP_BASE_URL, APP_NAME');
  });

  it('rejects an APP_BASE_URL that is not an http(s) URL, without echoing it (T26)', () => {
    for (const value of [
      'app.example.test',
      'ftp://app.example.test',
      'https://app.example.test/?x=1',
      'https://app.example.test/#x',
    ]) {
      expect(() => loadConfig({ ...complete, APP_BASE_URL: value })).toThrow(
        expect.objectContaining({
          message: expect.stringContaining('APP_BASE_URL'),
        }),
      );
    }
    expect(loadConfig({ ...complete, APP_BASE_URL: 'http://localhost:5173/app' }).app.baseUrl).toBe(
      'http://localhost:5173/app',
    );
  });

  it('requires the reminder settings (T25)', () => {
    expect(() => loadConfig({ ...complete, REMINDER_GROUP: undefined, REMINDER_ROLE_ARN: '' })).toThrow(
      'REMINDER_GROUP, REMINDER_ROLE_ARN',
    );
  });

  it('names every missing setting, but never a value', () => {
    expect(() => loadConfig({ ...complete, DB_HOST: undefined, EMAIL_FROM: '' })).toThrow('DB_HOST, EMAIL_FROM');
    expect(() => loadConfig({ ...complete, DB_HOST: undefined })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('pw') }),
    );
  });

  it('rejects a port that is not a number', () => {
    expect(() => loadConfig({ ...complete, DB_PORT: 'abc' })).toThrow('DB_PORT');
  });
});
