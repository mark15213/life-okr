'use client';

import { useState, useEffect, useCallback } from 'react';

const STORAGE_KEY = 'life-okr-auth';

export function usePasscode() {
    const [isAuthed, setIsAuthed] = useState(false);
    const [isChecking, setIsChecking] = useState(true);

    useEffect(() => {
        try {
            localStorage.removeItem(STORAGE_KEY);
        } catch {
            // localStorage can be unavailable in private or restricted contexts.
        }

        const refresh = () => { fetch('/api/auth/session', {
            cache: 'no-store',
            credentials: 'same-origin',
        })
            .then((res) => res.json())
            .then((data) => setIsAuthed(Boolean(data.authenticated)))
            .catch(() => setIsAuthed(false))
            .finally(() => setIsChecking(false)); };
        refresh();
        window.addEventListener('hustle-auth-changed', refresh);
        return () => window.removeEventListener('hustle-auth-changed', refresh);
    }, []);

    const verify = useCallback(async (code: string): Promise<boolean> => {
        const res = await fetch('/api/auth/unlock', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ code }),
        }).catch(() => null);

        if (res?.ok) {
            setIsAuthed(true);
            setIsChecking(false);
            window.dispatchEvent(new Event('hustle-auth-changed'));
            return true;
        }

        setIsAuthed(false);
        setIsChecking(false);
        return false;
    }, []);

    return { isAuthed, isChecking, verify };
}
