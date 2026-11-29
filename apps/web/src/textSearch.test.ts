import { describe, expect, it } from 'vitest'
import { foldSearchText } from './textSearch'

describe('foldSearchText', () => {
    it('ignores case and Turkish letters', () => {
        expect(foldSearchText('kurtlar-sofrası')).toBe('kurtlar-sofrasi')
        expect(foldSearchText('SOFRASI')).toBe('sofrasi')
        expect(foldSearchText('İSTANBUL')).toBe('istanbul')
        expect(foldSearchText('Işık')).toBe('isik')
        expect(foldSearchText('ŞĞÜÖÇ şğüöç')).toBe('sguoc sguoc')
        expect(foldSearchText('Café')).toBe('cafe')
    })

    it('lets a query typed with or without Turkish letters find the same name', () => {
        const name = foldSearchText('kurtlar-sofrası')
        for (const query of ['sofrasi', 'SOFRASI', 'sofrası', 'SOFRASİ', 'Sofrası']) {
            expect(name.includes(foldSearchText(query)), query).toBe(true)
        }
    })
})
