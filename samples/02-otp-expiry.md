# Why do OTP codes expire so fast?

**Pillar:** why-does · **Take:** An OTP's strength isn't only that it's secret — it's that it dies quickly. · **Narration:** 686 characters (~46 s)

## Script

**1. question** — _Why Does OTP Keep Changing? 🔐_

Authenticator app मा OTP code हरेक 30 seconds मा किन बदलिन्छ? एउटै code राख्दा के बिग्रन्थ्यो?

<sub>Visual: broll — Authenticator app with countdown timer on a 6-digit code (stock: "smartphone verification code")</sub>

**2. reveal** — _Less Time for Thieves_

किनभने code जति छिटो expire हुन्छ, चोर्नेलाई त्यति कम समय मिल्छ।

<sub>Visual: broll — Stock clip: hourglass timer (stock: "hourglass timer")</sub>

**3. mechanism** — _Secret Key + Time = Code_

तपाईंको phone को app र website सँग एउटै secret key हुन्छ। दुवैले त्यो key र अहिलेको समय मिलाएर एउटै code निकाल्छन्... internet बिना पनि।

<sub>Visual: broll — Phone and server icons, each combining a key icon and a clock into the same 6-digit code (stock: "server room lights")</sub>

**4. example** — _Stolen Code? Already Expired_

जस्तै, कसैले तपाईंको screen हेरेर code चोर्यो भने पनि, केही seconds पछि त्यो code काम नलाग्ने हुन्छ।

<sub>Visual: broll — Person glancing at someone else's phone screen (stock: "looking over shoulder phone")</sub>

**5. nuance** — _SMS OTP: Minutes, Varies_

तर याद गर्नुहोस्... SMS मा आउने OTP को समय भने प्रायः केही मिनेटको हुन्छ, र हरेक service अनुसार फरक हुन्छ।

<sub>Visual: broll — Generic SMS OTP message saying the code is valid for a few minutes (stock: "text message smartphone")</sub>

**6. takeaway** — _Secret + Short-Lived_

त्यसैले OTP को सुरक्षा गोप्य हुनुमा मात्र होइन... छिटो expire हुनुमा पनि छ।

<sub>Visual: broll — Stock clip: padlock security (stock: "padlock security")</sub>

**7. action_question** — _Never Share Your OTP_

र OTP कसैलाई पनि नभन्नुहोस्, bank को staff भनेर फोन गर्नेलाई पनि। तपाईंलाई कहिल्यै OTP माग्ने फोन आएको छ?

<sub>Visual: broll — Phone call icon with a red cross over 'OTP?' (stock: "man talking phone call")</sub>

## Cover

> OTP Code
> किन छिटो
> EXPIRE हुन्छ?

Highlight: **EXPIRE** · Accent: **OTP** · Icon: lock-timer · Pose: thinking

## Captions

**facebook**

OTP code किन यति छिटो expire हुन्छ? 🔐
यसको पछाडि एउटा simple तर smart security idea छ।
तपाईंलाई कहिल्यै OTP माग्ने फोन आएको छ? 👇

#TechExplained #NepaliTech #OTP #CyberSecurity #OnlineSafety

**instagram**

OTP code किन यति छिटो expire हुन्छ? 🔐
पछाडि एउटा smart security idea छ।
तपाईंलाई OTP माग्ने फोन आएको छ? 👇

#TechExplained #NepaliTech #OTP #CyberSecurity #OnlineSafety

**tiktok**

OTP किन छिटो expire हुन्छ? 🔐 👇

#TechExplained #NepaliTech #OTP #CyberSecurity

## Fact check

| Claim | Confidence | Evidence |
| --- | --- | --- |
| Authenticator-app codes (TOTP) typically change every 30 seconds. | High | RFC 6238 (TOTP) uses a 30-second default time step; Google Authenticator and similar apps follow it. |
| The app and the service share a secret key and compute the code from that key and the current time, so the app works without internet. | High | RFC 6238 / RFC 4226 algorithm description. |
| A short validity window limits how long a stolen code can be used. | High | Stated security rationale in RFC 6238 and authentication guidance. |
| SMS OTPs are usually valid for a few minutes and the duration varies by service. | High | Bank and service OTP messages state validity windows that differ by provider. |
| Scammers posing as bank staff ask for OTPs; banks advise never sharing them. | High | Bank and central bank consumer-awareness notices, including in Nepal. |

## Possible criticisms

- Servers often accept the previous or next 30-second code to allow for clock drift — 'केही seconds पछि' keeps this accurate without going into detail.
- Real-time phishing can still relay a code within its window — not claimed otherwise; the takeaway says expiry is one part of the security, alongside secrecy.
