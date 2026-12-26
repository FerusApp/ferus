/** The outside addresses of Ferus. The token is $FERUS on Solana, and there is only this one. */
export const LINKS = {
  github: process.env.NEXT_PUBLIC_GITHUB ?? 'https://github.com/FerusApp/ferus',
  x: process.env.NEXT_PUBLIC_X ?? 'https://x.com/FerusApp',
  buy: process.env.NEXT_PUBLIC_BUY ?? 'https://pump.fun/coin/E8QzsxUeVsECNSMes6nMJDvJhq45utHD6xvSCw8gpump',
};
/** Where a transaction can be looked at. A chain on this machine is only known here, so its node is named in the link. */
export const chainLink = (tx: string, local?: boolean): string => `https://explorer.solana.com/tx/${tx}${local ? `?cluster=custom&customUrl=${encodeURIComponent('http://127.0.0.1:8901')}` : ''}`;
