export const deliveryProviders = {
  email: ['resend', 'sendgrid', 'mailgun', 'smtp', 'email-relay'],
  sms: ['kudosity', 'twilio', 'sinch', 'sms-relay'],
} as const
export type Channel = keyof typeof deliveryProviders
export type DeliveryProvider = (typeof deliveryProviders)[Channel][number]
export const providerNames: Record<DeliveryProvider, string> = {
  resend: 'Resend',
  sendgrid: 'SendGrid',
  mailgun: 'Mailgun',
  smtp: 'SMTP (own mail server)',
  'email-relay': 'Custom email relay',
  kudosity: 'Kudosity',
  twilio: 'Twilio',
  sinch: 'Sinch',
  'sms-relay': 'Custom SMS relay',
}
export const isEmailProvider = (id: DeliveryProvider) =>
  deliveryProviders.email.some((p) => p === id)
export const regions: Partial<Record<DeliveryProvider, string[]>> = {
  sinch: ['us', 'eu', 'au', 'br', 'ca'],
  mailgun: ['us', 'eu'],
  sendgrid: ['us', 'eu'],
}
