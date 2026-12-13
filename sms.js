export async function sendSms(phone, text) {
  const provider = process.env.SMS_PROVIDER || 'console';
  if (provider === 'console') {
    console.log(`[SMS] ${phone} ${text}`);
    return;
  }
  if (provider !== 'esms') throw new Error('SMS_PROVIDER không hợp lệ.');

  const { ESMS_API_KEY: ApiKey, ESMS_SECRET_KEY: SecretKey, ESMS_BRANDNAME: Brandname } = process.env;
  if (!ApiKey || !SecretKey || !Brandname) throw new Error('Thiếu cấu hình eSMS.');

  const response = await fetch(
    'https://rest.esms.vn/MainService.svc/json/SendMultipleMessage_V4_post_json/',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ApiKey, SecretKey, Phone: phone, Content: text, Brandname, SmsType: '2' }),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!response.ok) throw new Error(`eSMS HTTP ${response.status}`);
  const { CodeResult } = await response.json();
  if (CodeResult !== '100') throw new Error(`eSMS trả mã ${CodeResult}.`);
}
