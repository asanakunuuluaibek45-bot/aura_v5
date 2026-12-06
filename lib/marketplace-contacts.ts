const MARKETPLACE_PHONE = "996500754654"

export const MARKETPLACE_CONTACTS = {
  phoneDisplay: "+996 500 754 654",
  phoneHref: `tel:+${MARKETPLACE_PHONE}`,
  whatsappHref: `https://wa.me/${MARKETPLACE_PHONE}`,
  telegramHref: `https://t.me/+${MARKETPLACE_PHONE}`,
  instagramHandle: "@golduchet",
  instagramHref: "https://instagram.com/golduchet",
  email: "asanakunuuluaibek45@gmail.com",
  emailHref: "mailto:asanakunuuluaibek45@gmail.com",
} as const

export function marketplaceProductInquiryHref(productName: string): string {
  const message = `Здравствуйте! Меня интересует украшение «${productName}» на маркетплейсе GOLDUCHET.`
  return `${MARKETPLACE_CONTACTS.whatsappHref}?text=${encodeURIComponent(message)}`
}
