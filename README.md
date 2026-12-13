# Batak Online

Arkadaşlarınla tarayıcıdan oynayabileceğin ihaleli batak. Oda kur, linki gönder, boş koltuklara bot ekle.

## Bilgisayarında çalıştırma
1. Node.js 18 veya üstü kur (https://nodejs.org).
2. Bu klasörde: `npm install` ve sonra `npm start`
3. Tarayıcıda http://localhost:3000 adresini aç.

## İnternete ücretsiz yayınlama (Render)
1. Bu klasörü bir GitHub deposuna yükle.
2. https://render.com adresinde GitHub ile ücretsiz hesap aç.
3. "New +" → "Blueprint" → depoyu seç → "Apply". (render.yaml ayarları otomatik okur.)
4. Birkaç dakika sonra `https://batak-online-xxxx.onrender.com` gibi bir adres verir. Linki arkadaşlarına gönder.

Not: Ücretsiz planda site 15 dakika kimse girmezse uyur; ilk açılış 30-60 saniye sürebilir.

## Kurallar
Oyun içindeki "Kurallar" bölümüne bak. Puanlama `game.js` içindeki `finishRound` fonksiyonundadır.
