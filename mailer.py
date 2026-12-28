"""Send email through Brevo's web API (works on free hosting) or ordinary SMTP."""
from __future__ import annotations

import os
import smtplib
from email.message import EmailMessage

import requests


def mail_configured() -> bool:
    env = os.environ.get
    return bool(env("MAIL_FROM") and env("BREVO_API_KEY")) or bool(
        env("SMTP_HOST") and env("SMTP_USER") and env("SMTP_PASSWORD"))


def send_mail(to: str, subject: str, text: str) -> None:
    env = os.environ.get
    sender = env("MAIL_FROM") or env("SMTP_USER", "")
    if env("BREVO_API_KEY"):
        response = requests.post(
            "https://api.brevo.com/v3/smtp/email",
            headers={"api-key": env("BREVO_API_KEY"), "Accept": "application/json"},
            json={"sender": {"email": sender}, "to": [{"email": to}], "subject": subject, "textContent": text},
            timeout=20)
        response.raise_for_status()
        return
    message = EmailMessage()
    message["From"], message["To"], message["Subject"] = sender, to, subject
    message.set_content(text)
    port = int(env("SMTP_PORT", "587"))
    server_class = smtplib.SMTP_SSL if port == 465 else smtplib.SMTP
    with server_class(env("SMTP_HOST"), port, timeout=20) as server:
        if port != 465:
            server.starttls()
        server.login(env("SMTP_USER"), env("SMTP_PASSWORD"))
        server.send_message(message)
