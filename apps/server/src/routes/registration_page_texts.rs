//! Turkish texts of the pages the server renders itself. The English text is the key, as in
//! the app's own language files; a text without an entry is shown in English.

use crate::services::text_language::TextLanguage;

pub(super) fn text(language: TextLanguage, english: &str) -> &str {
    match language {
        TextLanguage::English => english,
        TextLanguage::Turkish => TURKISH
            .iter()
            .find(|(key, _)| *key == english)
            .map_or(english, |(_, turkish)| turkish),
    }
}

/// Texts of the CAPTCHA script, passed to it in the page.
pub(super) const CAPTCHA_TEXTS: [&str; 7] = [
    "Loading CAPTCHA...",
    "CAPTCHA could not be initialized. Try again.",
    "CAPTCHA verification failed. Try again.",
    "CAPTCHA timed out. Try again.",
    "CAPTCHA is not supported in this browser.",
    "CAPTCHA could not be loaded. Check your connection and try again.",
    "CAPTCHA loading timed out. Check your connection and try again.",
];

#[rustfmt::skip]
const TURKISH: &[(&str, &str)] = &[
    // Creating an account
    ("Create your account", "Hesabını oluştur"),
    ("Voxpery opens again when your account is ready.", "Hesabın hazır olunca Voxpery yeniden açılır."),
    ("Username", "Kullanıcı adı"),
    ("Email", "E-posta"),
    ("Password", "Şifre"),
    ("At least 8", "En az 8"),
    ("Password again", "Şifre yeniden"),
    ("Invite code", "Davet kodu"),
    ("Create account", "Hesap oluştur"),
    ("Retry CAPTCHA", "CAPTCHA'yı yeniden dene"),
    // The three legal documents
    ("I accept the {}", "{}'nı kabul ediyorum"),
    ("I have read the {}", "{}'ni okudum"),
    ("Terms of Service", "Hizmet Şartları"),
    ("Privacy Notice", "Gizlilik Bildirimi"),
    ("KVKK Notice", "KVKK Aydınlatma Metni"),
    // Finishing a sign-up with Google
    ("Finish your account", "Hesabını tamamla"),
    ("One step left to sign up with Google: these documents.", "Google ile kayıt için tek adım kaldı: bu belgeler."),
    ("You can close this page if you do not want an account.", "Hesap istemiyorsan bu sayfayı kapatabilirsin."),
    // The account exists but the app was not reached
    ("Your account is ready", "Hesabın hazır"),
    ("Voxpery could not be opened from here. Return to the app and sign in with your email and password.", "Voxpery buradan açılamadı. Uygulamaya dön, e-postan ve şifrenle giriş yap."),
    ("You can close this page.", "Bu sayfayı kapatabilirsin."),
    // Back to the app after signing in
    ("You are signed in", "Giriş yapıldı"),
    ("Voxpery should open by itself. Keep this page open until it does.", "Voxpery kendiliğinden açılır. Açılana kadar bu sayfayı kapatma."),
    ("One more step", "Bir adım daha"),
    ("Voxpery should open by itself and ask for your code.", "Voxpery kendiliğinden açılır ve kodunu sorar."),
    ("Open Voxpery", "Voxpery'yi aç"),
    ("Sign-in could not be completed", "Giriş tamamlanamadı"),
    ("Return to Voxpery to see what went wrong and try again.", "Neyin ters gittiğini görmek ve yeniden denemek için Voxpery'ye dön."),
    ("Return to Voxpery", "Voxpery'ye dön"),
    ("Opening Voxpery...", "Voxpery açılıyor..."),
    ("If Voxpery did not open, use the button above.", "Voxpery açılmadıysa yukarıdaki düğmeyi kullan."),
    ("Voxpery did not open?", "Voxpery açılmadı mı?"),
    ("Copy this code and paste it in Voxpery under “Use a sign-in code”. It works once, for 5 minutes.", "Bu kodu kopyala ve Voxpery'de “Giriş kodu kullan” bölümüne yapıştır. Bir kez ve 5 dakika içinde kullanılabilir."),
    ("Copy", "Kopyala"),
    ("Copied", "Kopyalandı"),
    ("Select and copy", "Seçip kopyala"),
    // CAPTCHA
    ("Loading CAPTCHA...", "CAPTCHA yükleniyor..."),
    ("CAPTCHA could not be initialized. Try again.", "CAPTCHA başlatılamadı. Yeniden dene."),
    ("CAPTCHA verification failed. Try again.", "CAPTCHA doğrulaması başarısız. Yeniden dene."),
    ("CAPTCHA timed out. Try again.", "CAPTCHA zaman aşımına uğradı. Yeniden dene."),
    ("CAPTCHA is not supported in this browser.", "CAPTCHA bu tarayıcıda desteklenmiyor."),
    ("CAPTCHA could not be loaded. Check your connection and try again.", "CAPTCHA yüklenemedi. Bağlantını kontrol edip yeniden dene."),
    ("CAPTCHA loading timed out. Check your connection and try again.", "CAPTCHA zamanında yüklenmedi. Bağlantını kontrol edip yeniden dene."),
    // What can be wrong with a submitted form
    ("Passwords do not match", "Şifreler eşleşmiyor"),
    ("Password must be at least 8 characters", "Şifre en az 8 karakter olmalı"),
    ("Password must be at most 1024 characters", "Şifre en fazla 1024 karakter olmalı"),
    ("Email must be a valid format (e.g. user@domain)", "E-posta geçerli biçimde olmalı (ör. kullanici@alanadi)"),
    ("An account with this username or email already exists", "Bu kullanıcı adı ya da e-postayla bir hesap zaten var"),
    ("Username must be 3-32 characters", "Kullanıcı adı 3-32 karakter olmalı"),
    ("Username cannot start or end with an underscore or period", "Kullanıcı adı alt çizgi ya da noktayla başlayamaz ve bitemez"),
    ("Username cannot contain consecutive underscores or periods", "Kullanıcı adında art arda alt çizgi ya da nokta olamaz"),
    ("Username may only contain letters, numbers, underscores, and periods", "Kullanıcı adında yalnız harf, rakam, alt çizgi ve nokta olabilir"),
    ("This username is reserved. Choose another one.", "Bu kullanıcı adı ayrılmış. Başka bir ad seç."),
    ("The current Terms of Service must be accepted", "Güncel Hizmet Şartları'nın kabul edilmesi gerekiyor"),
    ("The current Privacy Notice must be acknowledged", "Güncel Gizlilik Bildirimi'nin onaylanması gerekiyor"),
    ("The current KVKK Notice must be acknowledged", "Güncel KVKK Aydınlatma Metni'nin onaylanması gerekiyor"),
    ("CAPTCHA token is required", "CAPTCHA doğrulamasını tamamla"),
    ("CAPTCHA verification failed. Please retry the challenge.", "CAPTCHA doğrulaması başarısız. Lütfen yeniden dene."),
    ("CAPTCHA verification service is temporarily unavailable. Please try again.", "CAPTCHA doğrulama hizmeti geçici olarak kullanılamıyor. Lütfen yeniden dene."),
    ("Too many register attempts for this email. Please wait and try again.", "Bu e-posta için çok fazla kayıt denemesi. Lütfen bekleyip yeniden dene."),
    ("Too many accounts created from this IP address. Please try again later.", "Bu IP adresinden çok fazla hesap açıldı. Lütfen daha sonra yeniden dene."),
    ("A valid invite link is required to create an account on this server", "Bu sunucuda hesap açmak için geçerli bir davet bağlantısı gerekli"),
    ("This invite link has expired. Ask for a new one.", "Bu davet bağlantısının süresi doldu. Yeni bir bağlantı iste."),
    ("This invite link has been used by as many people as it allows. Ask for a new one.", "Bu davet bağlantısının kişi sınırı doldu. Yeni bir bağlantı iste."),
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_texts_stay_in_english_and_keys_are_unique() {
        assert_eq!(
            text(TextLanguage::Turkish, "Something new"),
            "Something new"
        );
        assert_eq!(text(TextLanguage::English, "Username"), "Username");
        let mut keys: Vec<_> = TURKISH.iter().map(|(key, _)| key).collect();
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), TURKISH.len());
    }

    #[test]
    fn the_captcha_script_and_its_texts_name_the_same_messages() {
        let script = include_str!("desktop_registration_captcha.js");
        for english in CAPTCHA_TEXTS {
            assert!(
                script.contains(&format!("'{english}'")),
                "unused: {english}"
            );
            assert_ne!(text(TextLanguage::Turkish, english), english);
        }
        for message in script.split("fail('").skip(1) {
            let message = message.split('\'').next().unwrap_or_default();
            assert!(CAPTCHA_TEXTS.contains(&message), "missing: {message}");
        }
    }
}
