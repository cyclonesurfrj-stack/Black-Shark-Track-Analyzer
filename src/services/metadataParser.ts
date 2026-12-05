export interface AudioMetadata {
  title?: string;
  artist?: string;
  album?: string;
  year?: string;
  genre?: string;
  encodedBpm?: number;
  initialKey?: string;
  encoderSoftware?: string;
  isrc?: string;
  coverArtDataUrl?: string;
  coverArtMime?: string;
  sha256?: string;
  containerFormat?: string;
  tagSource?: string;
  fileSizeBytes?: number;
}

const ID3V1_GENRES = [
  'Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal',
  'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial',
  'Alternative', 'Ska', 'Death Metal', 'Pranks', 'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop',
  'Vocal', 'Jazz+Funk', 'Fusion', 'Trance', 'Classical', 'Instrumental', 'Acid', 'House', 'Game',
  'Sound Clip', 'Gospel', 'Noise', 'Alternative Rock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative',
  'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave', 'Techno-Industrial', 'Electronic',
  'Pop-Folk', 'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap',
  'Pop/Funk', 'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychedelic', 'Rave', 'Showtunes',
  'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll',
  'Hard Rock', 'Folk', 'Folk-Rock', 'National Folk', 'Swing', 'Fast Fusion', 'Bebop', 'Latin', 'Revival',
  'Celtic', 'Bluegrass', 'Avantgarde', 'Gothic Rock', 'Progressive Rock', 'Psychedelic Rock', 'Symphonic Rock',
  'Slow Rock', 'Big Band', 'Chorus', 'Easy Listening', 'Acoustic', 'Humour', 'Speech', 'Chanson',
  'Opera', 'Chamber Music', 'Sonata', 'Symphony', 'Booty Bass', 'Primus', 'Porn Groove', 'Satire',
  'Slow Jam', 'Club', 'Tango', 'Samba', 'Folklore', 'Ballad', 'Power Ballad', 'Rhythmic Soul',
  'Freestyle', 'Duet', 'Punk Rock', 'Drum Solo', 'A Cappella', 'Euro-House', 'Dance Hall', 'Goa',
  'Drum & Bass', 'Club-House', 'Hardcore', 'Terror', 'Indie', 'BritPop', 'Afro-Punk', 'Polsk Punk',
  'Beat', 'Christian Gangsta Rap', 'Heavy Metal', 'Black Metal', 'Crossover', 'Contemporary Christian',
  'Christian Rock', 'Merengue', 'Salsa', 'Thrash Metal', 'Anime', 'JPop', 'Synthpop', 'Abstract',
  'Art Rock', 'Baroque', 'Bhangra', 'Big Beat', 'Breakbeat', 'Chillout', 'Downtempo', 'Dub', 'EBM',
  'Eclectic', 'Electro', 'Electroclash', 'Emo', 'Experimental', 'Garage', 'Global', 'IDM', 'Illbient',
  'Industro-Goth', 'Jam Band', 'Krautrock', 'Leftfield', 'Lounge', 'Math Rock', 'New Romantic', 'Nu-Breakz',
  'Post-Punk', 'Post-Rock', 'Psytrance', 'Shoegaze', 'Space Rock', 'Trop Rock', 'World Music', 'Neoclassical',
  'Audiobook', 'Audio Theatre', 'Neue Deutsche Welle', 'Podcast', 'Indie Rock', 'G-Funk', 'Dubstep',
  'Garage Rock', 'Psybient',
];

const MAX_TAG_SLICE_BYTES = 4 * 1024 * 1024;
const MAX_COVER_BYTES = 2.5 * 1024 * 1024;

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    chunks.push(String.fromCharCode(...sub));
  }
  return btoa(chunks.join(''));
}

async function computeFileSha256(file: File): Promise<string | undefined> {
  try {
    if (typeof window === 'undefined' || !window.crypto?.subtle) {
      return undefined;
    }
    const buffer = await file.arrayBuffer();
    const hashBuffer = await window.crypto.subtle.digest('SHA-256', buffer);
    const hashArray = new Uint8Array(hashBuffer);
    let hex = '';
    for (let i = 0; i < hashArray.length; i++) {
      hex += hashArray[i].toString(16).padStart(2, '0');
    }
    return hex;
  } catch {
    return undefined;
  }
}

function parseNumericBpm(raw: string): number | undefined {
  const normalized = raw.replace(',', '.').trim();
  const match = normalized.match(/(\d{2,3}(?:\.\d{1,3})?)/);
  if (!match) return undefined;
  const val = Number.parseFloat(match[1]);
  if (!Number.isFinite(val) || val < 30 || val > 320) return undefined;
  return Math.round(val * 100) / 100;
}

function decodeText(bytes: Uint8Array, encodingByte: number = 0): string {
  try {
    if (encodingByte === 0) {
      const decoder = new TextDecoder('latin1');
      return decoder.decode(bytes).replace(/\0+$/, '').trim();
    } else if (encodingByte === 1) {
      const decoder = new TextDecoder('utf-16');
      return decoder.decode(bytes).replace(/\0+$/, '').trim();
    } else if (encodingByte === 2) {
      const decoder = new TextDecoder('utf-16be');
      return decoder.decode(bytes).replace(/\0+$/, '').trim();
    } else if (encodingByte === 3) {
      const decoder = new TextDecoder('utf-8');
      return decoder.decode(bytes).replace(/\0+$/, '').trim();
    }
  } catch {
    let s = '';
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] !== 0) s += String.fromCharCode(bytes[i]);
    }
    return s.trim();
  }
  return '';
}

function parseId3v2FrameText(frameData: Uint8Array): string {
  if (frameData.length <= 1) return '';
  const encoding = frameData[0];
  const textBytes = frameData.subarray(1);
  return decodeText(textBytes, encoding);
}

function removeUnsynchronisation(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  let writeIdx = 0;
  for (let i = 0; i < bytes.length; i++) {
    out[writeIdx++] = bytes[i];
    if (bytes[i] === 0xff && i + 1 < bytes.length && bytes[i + 1] === 0x00) {
      i++;
    }
  }
  return out.subarray(0, writeIdx);
}

function sniffImageMime(bytes: Uint8Array, declaredMime: string): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  const lower = declaredMime.toLowerCase().trim();
  if (lower === 'jpg' || lower === 'image/jpg' || lower === 'image/jpeg') return 'image/jpeg';
  if (lower === 'png' || lower === 'image/png') return 'image/png';
  if (lower === 'image/webp') return 'image/webp';
  return null;
}

function skipEncodedCString(bytes: Uint8Array, startOffset: number, encoding: number): number {
  if (encoding === 1 || encoding === 2) {
    // UTF-16 double-null terminator
    let pos = startOffset;
    while (pos + 1 < bytes.length) {
      if (bytes[pos] === 0x00 && bytes[pos + 1] === 0x00) {
        return pos + 2;
      }
      pos += 2;
    }
    return bytes.length;
  }
  let pos = startOffset;
  while (pos < bytes.length && bytes[pos] !== 0x00) {
    pos++;
  }
  return Math.min(bytes.length, pos + 1);
}

/**
 * Extracts embedded cover art from ID3v2.3/v2.4 APIC frame or ID3v2.2 PIC frame.
 */
function parseId3PictureFrame(
  frameData: Uint8Array,
  isV22Pic: boolean,
): { dataUrl: string; mime: string } | null {
  if (frameData.length < 16 || frameData.length > MAX_COVER_BYTES) return null;
  const encoding = frameData[0];
  let cursor = 1;
  let declaredMime: string;

  if (isV22Pic) {
    if (cursor + 3 > frameData.length) return null;
    declaredMime = String.fromCharCode(
      frameData[cursor],
      frameData[cursor + 1],
      frameData[cursor + 2],
    );
    cursor += 3;
  } else {
    const mimeStart = cursor;
    while (cursor < frameData.length && frameData[cursor] !== 0x00) {
      cursor++;
    }
    declaredMime = decodeText(frameData.subarray(mimeStart, cursor), 0);
    cursor = Math.min(frameData.length, cursor + 1);
  }

  // Picture type byte (e.g. 0x03 = Front Cover)
  if (cursor >= frameData.length) return null;
  cursor += 1;

  // Null-terminated description string
  cursor = skipEncodedCString(frameData, cursor, encoding);
  if (cursor >= frameData.length) return null;

  let imgBytes = frameData.subarray(cursor);

  // Some encoders leave 1-2 stray leading zeroes before JPEG/PNG magic
  for (let trim = 0; trim < 4 && imgBytes.length > 8; trim++) {
    if (
      (imgBytes[0] === 0xff && imgBytes[1] === 0xd8) ||
      (imgBytes[0] === 0x89 && imgBytes[1] === 0x50)
    ) {
      break;
    }
    if (imgBytes[0] === 0x00) {
      imgBytes = imgBytes.subarray(1);
    } else {
      break;
    }
  }

  const mime = sniffImageMime(imgBytes, declaredMime);
  if (!mime || imgBytes.length < 32) return null;

  return {
    mime,
    dataUrl: `data:${mime};base64,${bytesToBase64(imgBytes)}`,
  };
}

function readId3v2TotalSize(data: DataView): number | null {
  if (data.byteLength < 10) return null;
  if (
    data.getUint8(0) !== 0x49 ||
    data.getUint8(1) !== 0x44 ||
    data.getUint8(2) !== 0x33
  ) {
    return null;
  }
  const size =
    ((data.getUint8(6) & 0x7f) << 21) |
    ((data.getUint8(7) & 0x7f) << 14) |
    ((data.getUint8(8) & 0x7f) << 7) |
    (data.getUint8(9) & 0x7f);
  return 10 + size;
}

function parseId3v2(data: DataView): Partial<AudioMetadata> | null {
  if (data.byteLength < 10) return null;
  if (
    data.getUint8(0) !== 0x49 ||
    data.getUint8(1) !== 0x44 ||
    data.getUint8(2) !== 0x33
  ) {
    return null;
  }

  const majorVersion = data.getUint8(3);
  const tagFlags = data.getUint8(5);
  const globalUnsync = (tagFlags & 0x80) !== 0;

  const totalTagSize =
    ((data.getUint8(6) & 0x7f) << 21) |
    ((data.getUint8(7) & 0x7f) << 14) |
    ((data.getUint8(8) & 0x7f) << 7) |
    (data.getUint8(9) & 0x7f);

  const meta: Partial<AudioMetadata> = {
    tagSource: `ID3v2.${majorVersion}`,
  };
  let offset = 10;
  const maxOffset = Math.min(data.byteLength, 10 + totalTagSize);

  // Skip optional ID3v2.3/2.4 extended header if bit 6 is set
  if ((majorVersion === 3 || majorVersion === 4) && (tagFlags & 0x40) !== 0 && offset + 4 <= maxOffset) {
    const extSize =
      majorVersion === 4
        ? ((data.getUint8(offset) & 0x7f) << 21) |
          ((data.getUint8(offset + 1) & 0x7f) << 14) |
          ((data.getUint8(offset + 2) & 0x7f) << 7) |
          (data.getUint8(offset + 3) & 0x7f)
        : 4 + data.getUint32(offset, false);
    offset += Math.max(4, extSize);
  }

  if (majorVersion === 2) {
    while (offset + 6 < maxOffset) {
      const id = String.fromCharCode(
        data.getUint8(offset),
        data.getUint8(offset + 1),
        data.getUint8(offset + 2),
      );
      if (id.charCodeAt(0) === 0) break;
      const frameSize =
        (data.getUint8(offset + 3) << 16) |
        (data.getUint8(offset + 4) << 8) |
        data.getUint8(offset + 5);
      offset += 6;
      if (offset + frameSize > maxOffset || frameSize <= 0) break;

      let frameData = new Uint8Array(data.buffer, data.byteOffset + offset, frameSize);
      if (globalUnsync) {
        frameData = removeUnsynchronisation(frameData);
      }

      if (id === 'PIC' && !meta.coverArtDataUrl) {
        const pic = parseId3PictureFrame(frameData, true);
        if (pic) {
          meta.coverArtDataUrl = pic.dataUrl;
          meta.coverArtMime = pic.mime;
        }
      } else {
        const text = parseId3v2FrameText(frameData);
        if (id === 'TT2' && text) meta.title = text;
        if (id === 'TP1' && text) meta.artist = text;
        if (id === 'TAL' && text) meta.album = text;
        if (id === 'TYE' && text) meta.year = text.slice(0, 4);
        if (id === 'TCO' && text) meta.genre = cleanGenre(text);
        if (id === 'TBP' && text) {
          const bpm = parseNumericBpm(text);
          if (bpm) meta.encodedBpm = bpm;
        }
        if (id === 'TKE' && text) meta.initialKey = text;
        if (id === 'TSS' && text) meta.encoderSoftware = text;
        if (id === 'TRC' && text) meta.isrc = text;
      }

      offset += frameSize;
    }
  } else if (majorVersion === 3 || majorVersion === 4) {
    while (offset + 10 < maxOffset) {
      const id = String.fromCharCode(
        data.getUint8(offset),
        data.getUint8(offset + 1),
        data.getUint8(offset + 2),
        data.getUint8(offset + 3),
      );
      if (id.charCodeAt(0) === 0) break;

      let frameSize: number;
      if (majorVersion === 4) {
        frameSize =
          ((data.getUint8(offset + 4) & 0x7f) << 21) |
          ((data.getUint8(offset + 5) & 0x7f) << 14) |
          ((data.getUint8(offset + 6) & 0x7f) << 7) |
          (data.getUint8(offset + 7) & 0x7f);
      } else {
        frameSize = data.getUint32(offset + 4, false);
      }

      const formatFlags = data.getUint8(offset + 9);
      offset += 10;
      if (offset + frameSize > maxOffset || frameSize <= 0) break;

      let frameData = new Uint8Array(data.buffer, data.byteOffset + offset, frameSize);

      // Handle ID3v2.4 data length indicator (bit 0) and frame unsync (bit 1)
      if (majorVersion === 4) {
        if ((formatFlags & 0x01) !== 0 && frameData.length > 4) {
          frameData = frameData.subarray(4);
        }
        if (globalUnsync || (formatFlags & 0x02) !== 0) {
          frameData = removeUnsynchronisation(frameData);
        }
      } else if (globalUnsync) {
        frameData = removeUnsynchronisation(frameData);
      }

      if (id === 'APIC' && !meta.coverArtDataUrl) {
        const pic = parseId3PictureFrame(frameData, false);
        if (pic) {
          meta.coverArtDataUrl = pic.dataUrl;
          meta.coverArtMime = pic.mime;
        }
      } else if (id === 'TXXX') {
        // Custom DJ tags (e.g. Serato/Traktor/Rekordbox BPM or INITIALKEY)
        if (frameData.length > 2) {
          const enc = frameData[0];
          const valStart = skipEncodedCString(frameData, 1, enc);
          const desc = decodeText(frameData.subarray(1, Math.max(1, valStart - 1)), enc).toUpperCase();
          const val = decodeText(frameData.subarray(valStart), enc);
          if (val) {
            if ((desc.includes('BPM') || desc === 'TEMPO') && !meta.encodedBpm) {
              const bpm = parseNumericBpm(val);
              if (bpm) meta.encodedBpm = bpm;
            }
            if (desc.includes('KEY') && !meta.initialKey) {
              meta.initialKey = val;
            }
          }
        }
      } else {
        const text = parseId3v2FrameText(frameData);
        if (id === 'TIT2' && text) meta.title = text;
        if (id === 'TPE1' && text) meta.artist = text;
        if (id === 'TALB' && text) meta.album = text;
        if ((id === 'TYER' || id === 'TDRC') && text) meta.year = text.slice(0, 4);
        if (id === 'TCON' && text) meta.genre = cleanGenre(text);
        if (id === 'TBPM' && text) {
          const bpm = parseNumericBpm(text);
          if (bpm) meta.encodedBpm = bpm;
        }
        if (id === 'TKEY' && text) meta.initialKey = text;
        if ((id === 'TSSE' || id === 'TENC') && text && !meta.encoderSoftware) {
          meta.encoderSoftware = text;
        }
        if (id === 'TSRC' && text) meta.isrc = text;
      }

      offset += frameSize;
    }
  }

  return Object.keys(meta).length > 1 ? meta : null;
}

function parseId3v1(bytes: Uint8Array): Partial<AudioMetadata> | null {
  if (bytes.length < 128) return null;
  const offset = bytes.length - 128;
  const magic = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2]);
  if (magic !== 'TAG') return null;

  const latin1Decoder = new TextDecoder('latin1');
  const readField = (start: number, length: number): string => {
    const raw = bytes.subarray(offset + start, offset + start + length);
    return latin1Decoder.decode(raw).replace(/\0+$/, '').trim();
  };

  const title = readField(3, 30);
  const artist = readField(33, 30);
  const album = readField(63, 30);
  const year = readField(93, 4);
  const genreCode = bytes[offset + 127];
  const genre = genreCode < ID3V1_GENRES.length ? ID3V1_GENRES[genreCode] : undefined;

  const res: Partial<AudioMetadata> = { tagSource: 'ID3v1' };
  if (title) res.title = title;
  if (artist) res.artist = artist;
  if (album) res.album = album;
  if (year) res.year = year;
  if (genre) res.genre = genre;

  return Object.keys(res).length > 1 ? res : null;
}

function cleanGenre(genreStr: string): string {
  const match = genreStr.match(/^\((\d+)\)(.*)$/);
  if (match) {
    const code = parseInt(match[1], 10);
    const remainder = match[2]?.trim();
    if (remainder) return remainder;
    if (code < ID3V1_GENRES.length) return ID3V1_GENRES[code];
  }
  return genreStr;
}

/**
 * Robust parser for RIFF / WAV files.
 * Reads embedded 'id3 ' / 'ID3 ' chunks and 'LIST' -> 'INFO' subchunks (including ISFT software).
 */
function parseWav(buffer: ArrayBuffer): Partial<AudioMetadata> | null {
  const data = new DataView(buffer);
  if (data.byteLength < 12) return null;

  const riff = String.fromCharCode(
    data.getUint8(0),
    data.getUint8(1),
    data.getUint8(2),
    data.getUint8(3),
  );
  const wave = String.fromCharCode(
    data.getUint8(8),
    data.getUint8(9),
    data.getUint8(10),
    data.getUint8(11),
  );

  if (riff !== 'RIFF' && riff !== 'RIFX') return null;
  if (wave !== 'WAVE') return null;

  const isLittleEndian = riff === 'RIFF';
  let offset = 12;
  const meta: Partial<AudioMetadata> = {
    containerFormat: 'WAV (RIFF/PCM)',
    tagSource: 'WAV RIFF Header',
  };
  const latin1Decoder = new TextDecoder('latin1');

  while (offset + 8 <= data.byteLength) {
    const chunkId = String.fromCharCode(
      data.getUint8(offset),
      data.getUint8(offset + 1),
      data.getUint8(offset + 2),
      data.getUint8(offset + 3),
    );
    const chunkSize = data.getUint32(offset + 4, isLittleEndian);
    offset += 8;

    if (chunkSize <= 0 || offset + chunkSize > data.byteLength) {
      break;
    }

    if (chunkId.toLowerCase() === 'id3 ') {
      const id3Data = new DataView(buffer, offset, chunkSize);
      const parsedId3 = parseId3v2(id3Data);
      if (parsedId3) {
        Object.assign(meta, parsedId3, {
          containerFormat: 'WAV (RIFF/PCM)',
          tagSource: `WAV + ${parsedId3.tagSource ?? 'ID3v2'}`,
        });
      }
    } else if (chunkId === 'LIST') {
      if (chunkSize >= 4) {
        const listType = String.fromCharCode(
          data.getUint8(offset),
          data.getUint8(offset + 1),
          data.getUint8(offset + 2),
          data.getUint8(offset + 3),
        );
        if (listType === 'INFO') {
          let infoOffset = offset + 4;
          const infoEnd = offset + chunkSize;

          while (infoOffset + 8 <= infoEnd) {
            const subId = String.fromCharCode(
              data.getUint8(infoOffset),
              data.getUint8(infoOffset + 1),
              data.getUint8(infoOffset + 2),
              data.getUint8(infoOffset + 3),
            );
            const subSize = data.getUint32(infoOffset + 4, isLittleEndian);
            infoOffset += 8;

            if (subSize <= 0 || infoOffset + subSize > infoEnd) break;

            const textBytes = new Uint8Array(buffer, infoOffset, subSize);
            const text = latin1Decoder.decode(textBytes).replace(/\0+$/, '').trim();

            if (subId === 'INAM' && text && !meta.title) meta.title = text;
            if (subId === 'IART' && text && !meta.artist) meta.artist = text;
            if (subId === 'IPRD' && text && !meta.album) meta.album = text;
            if (subId === 'ICRD' && text && !meta.year) meta.year = text.slice(0, 4);
            if (subId === 'IGNR' && text && !meta.genre) meta.genre = cleanGenre(text);
            if (subId === 'ISFT' && text && !meta.encoderSoftware) meta.encoderSoftware = text;
            if (subId === 'ISRC' && text && !meta.isrc) meta.isrc = text;
            if ((subId === 'IBPM' || subId === 'TBPM') && text && !meta.encodedBpm) {
              const bpm = parseNumericBpm(text);
              if (bpm) meta.encodedBpm = bpm;
            }

            infoOffset += subSize + (subSize % 2);
          }
        }
      }
    }

    offset += chunkSize + (chunkSize % 2);
  }

  return meta;
}

/**
 * AIFF parser: handles FORM AIFF / AIFC with NAME, AUTH, ID3 chunks.
 */
function parseAiff(buffer: ArrayBuffer): Partial<AudioMetadata> | null {
  const data = new DataView(buffer);
  if (data.byteLength < 12) return null;

  const form = String.fromCharCode(
    data.getUint8(0),
    data.getUint8(1),
    data.getUint8(2),
    data.getUint8(3),
  );
  const type = String.fromCharCode(
    data.getUint8(8),
    data.getUint8(9),
    data.getUint8(10),
    data.getUint8(11),
  );

  if (form !== 'FORM' || (type !== 'AIFF' && type !== 'AIFC')) return null;

  let offset = 12;
  const meta: Partial<AudioMetadata> = {
    containerFormat: `AIFF (${type})`,
    tagSource: 'AIFF Chunks',
  };
  const latin1Decoder = new TextDecoder('latin1');

  while (offset + 8 <= data.byteLength) {
    const chunkId = String.fromCharCode(
      data.getUint8(offset),
      data.getUint8(offset + 1),
      data.getUint8(offset + 2),
      data.getUint8(offset + 3),
    );
    const chunkSize = data.getUint32(offset + 4, false);
    offset += 8;

    if (chunkSize <= 0 || offset + chunkSize > data.byteLength) break;

    if (chunkId.toUpperCase() === 'ID3 ') {
      const id3Data = new DataView(buffer, offset, chunkSize);
      const parsedId3 = parseId3v2(id3Data);
      if (parsedId3) {
        Object.assign(meta, parsedId3, {
          containerFormat: `AIFF (${type})`,
          tagSource: `AIFF + ${parsedId3.tagSource ?? 'ID3v2'}`,
        });
      }
    } else if (chunkId === 'NAME') {
      const bytes = new Uint8Array(buffer, offset, chunkSize);
      meta.title = latin1Decoder.decode(bytes).replace(/\0+$/, '').trim();
    } else if (chunkId === 'AUTH') {
      const bytes = new Uint8Array(buffer, offset, chunkSize);
      meta.artist = latin1Decoder.decode(bytes).replace(/\0+$/, '').trim();
    }

    offset += chunkSize + (chunkSize % 2);
  }

  return meta;
}

/**
 * FLAC parser: reads VORBIS_COMMENT (type 4) + METADATA_BLOCK_PICTURE (type 6) cover art.
 */
function parseFlac(buffer: ArrayBuffer): Partial<AudioMetadata> | null {
  const data = new DataView(buffer);
  if (data.byteLength < 4) return null;
  const magic = String.fromCharCode(
    data.getUint8(0),
    data.getUint8(1),
    data.getUint8(2),
    data.getUint8(3),
  );
  if (magic !== 'fLaC') return null;

  let offset = 4;
  const meta: Partial<AudioMetadata> = {
    containerFormat: 'FLAC Lossless',
    tagSource: 'FLAC Vorbis',
  };
  const utf8 = new TextDecoder('utf-8');

  while (offset + 4 <= data.byteLength) {
    const headerByte = data.getUint8(offset);
    const isLast = (headerByte & 0x80) !== 0;
    const blockType = headerByte & 0x7f;
    const blockSize =
      (data.getUint8(offset + 1) << 16) |
      (data.getUint8(offset + 2) << 8) |
      data.getUint8(offset + 3);
    offset += 4;

    if (offset + blockSize > data.byteLength) break;

    if (blockType === 4) {
      let commentOffset = offset;
      const vendorLen = data.getUint32(commentOffset, true);
      if (vendorLen > 0 && commentOffset + 4 + vendorLen <= offset + blockSize) {
        const vendorStr = utf8
          .decode(new Uint8Array(buffer, commentOffset + 4, vendorLen))
          .trim();
        if (vendorStr) meta.encoderSoftware = vendorStr;
      }
      commentOffset += 4 + vendorLen;

      if (commentOffset + 4 <= offset + blockSize) {
        const userCommentListLen = data.getUint32(commentOffset, true);
        commentOffset += 4;

        for (let i = 0; i < userCommentListLen && commentOffset + 4 <= offset + blockSize; i++) {
          const length = data.getUint32(commentOffset, true);
          commentOffset += 4;
          if (commentOffset + length > offset + blockSize) break;

          const commentBytes = new Uint8Array(buffer, commentOffset, length);
          commentOffset += length;
          const comment = utf8.decode(commentBytes);
          const eqIdx = comment.indexOf('=');
          if (eqIdx > 0) {
            const key = comment.substring(0, eqIdx).toUpperCase();
            const val = comment.substring(eqIdx + 1).trim();
            if (key === 'TITLE' && val) meta.title = val;
            if (key === 'ARTIST' && val) meta.artist = val;
            if (key === 'ALBUM' && val) meta.album = val;
            if ((key === 'DATE' || key === 'YEAR') && val) meta.year = val.slice(0, 4);
            if (key === 'GENRE' && val) meta.genre = cleanGenre(val);
            if ((key === 'BPM' || key === 'TEMPO') && val) {
              const bpm = parseNumericBpm(val);
              if (bpm) meta.encodedBpm = bpm;
            }
            if ((key === 'INITIALKEY' || key === 'KEY') && val) meta.initialKey = val;
            if (key === 'ISRC' && val) meta.isrc = val;
            if (key === 'ENCODER' && val) meta.encoderSoftware = val;
          }
        }
      }
    } else if (blockType === 6 && !meta.coverArtDataUrl && blockSize > 32 && blockSize <= MAX_COVER_BYTES) {
      // METADATA_BLOCK_PICTURE
      let picOff = offset + 4; // skip picture type
      if (picOff + 4 <= offset + blockSize) {
        const mimeLen = data.getUint32(picOff, false);
        picOff += 4;
        if (picOff + mimeLen + 4 <= offset + blockSize) {
          const declaredMime = utf8.decode(new Uint8Array(buffer, picOff, mimeLen));
          picOff += mimeLen;
          const descLen = data.getUint32(picOff, false);
          picOff += 4 + descLen + 16; // skip width, height, depth, colors
          if (picOff + 4 <= offset + blockSize) {
            const imgLen = data.getUint32(picOff, false);
            picOff += 4;
            if (imgLen > 32 && imgLen <= MAX_COVER_BYTES && picOff + imgLen <= offset + blockSize) {
              const imgBytes = new Uint8Array(buffer, picOff, imgLen);
              const mime = sniffImageMime(imgBytes, declaredMime);
              if (mime) {
                meta.coverArtMime = mime;
                meta.coverArtDataUrl = `data:${mime};base64,${bytesToBase64(imgBytes)}`;
              }
            }
          }
        }
      }
    }

    if (isLast) break;
    offset += blockSize;
  }

  return meta;
}

export function parseFilenameHeuristic(filename: string): Partial<AudioMetadata> {
  let clean = filename.replace(/\.[a-zA-Z0-9]+$/i, '').trim();
  clean = clean.replace(/^\[?\d{1,3}\]?[\s._-]+/, '').trim();

  const splitHyphen = clean.split(/\s+[-–—]\s+/);
  if (splitHyphen.length >= 2) {
    const artist = splitHyphen[0].trim();
    const title = splitHyphen.slice(1).join(' - ').trim();
    if (artist && title) {
      return { artist, title };
    }
  }

  const prettifiedTitle = clean.replace(/_/g, ' ').trim();
  return { title: prettifiedTitle };
}

function detectContainerByExtension(ext: string, magicWord: number | null): string {
  if (magicWord === 0x52494646 || magicWord === 0x52494658) return 'WAV (RIFF/PCM)';
  if (magicWord === 0x664c6143) return 'FLAC Lossless';
  if (magicWord === 0x464f524d) return 'AIFF';
  if (magicWord === 0x4f676753) return 'OGG Container';
  if (ext === 'mp3') return 'MPEG-1/2 Audio Layer III (MP3)';
  if (ext === 'm4a' || ext === 'aac') return 'MP4 / AAC Audio';
  if (ext === 'ogg') return 'OGG Audio';
  return ext ? ext.toUpperCase() : 'Áudio Digital';
}

/**
 * Cryptographic & Binary Local Audio Metadata Extractor.
 * Scans binary headers (ID3v2.2/2.3/2.4, ID3v1, WAV RIFF INFO/ID3, AIFF, FLAC),
 * extracts embedded cover art in Base64, encoded BPM, initial key, encoder software,
 * and computes the SHA-256 cryptographic digest entirely client-side before remote analysis.
 */
export async function extractAudioMetadata(file: File): Promise<AudioMetadata> {
  const filename = file.name || '';
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  const result: AudioMetadata = {
    fileSizeBytes: file.size,
  };

  const shaPromise = computeFileSha256(file);

  try {
    // 1. Inspect initial 16 bytes to determine exact ID3v2 header size or container magic
    const probeBuffer = await file.slice(0, Math.min(file.size, 16)).arrayBuffer();
    const probeView = new DataView(probeBuffer);
    const magicWord = probeView.byteLength >= 4 ? probeView.getUint32(0, false) : null;
    result.containerFormat = detectContainerByExtension(ext, magicWord);

    const id3DeclaredTotal = readId3v2TotalSize(probeView);
    const desiredSliceSize = Math.min(
      file.size,
      Math.min(
        MAX_TAG_SLICE_BYTES,
        Math.max(512 * 1024, id3DeclaredTotal ?? 512 * 1024),
      ),
    );

    const headerBuffer = await file.slice(0, desiredSliceSize).arrayBuffer();
    const headerData = new DataView(headerBuffer);

    if (ext === 'wav' || magicWord === 0x52494646 || magicWord === 0x52494658) {
      const wavMeta = parseWav(headerBuffer);
      if (wavMeta) Object.assign(result, wavMeta);
    } else if (ext === 'aif' || ext === 'aiff' || magicWord === 0x464f524d) {
      const aiffMeta = parseAiff(headerBuffer);
      if (aiffMeta) Object.assign(result, aiffMeta);
    } else if (ext === 'flac' || magicWord === 0x664c6143) {
      const flacMeta = parseFlac(headerBuffer);
      if (flacMeta) Object.assign(result, flacMeta);
    } else {
      const id3v2Meta = parseId3v2(headerData);
      if (id3v2Meta) Object.assign(result, id3v2Meta);
    }

    // Check trailing 128-byte ID3v1 tag if core fields are still missing
    if (file.size >= 128 && (!result.title || !result.artist || !result.year)) {
      try {
        const tailBuffer = await file.slice(file.size - 128, file.size).arrayBuffer();
        const id3v1Meta = parseId3v1(new Uint8Array(tailBuffer));
        if (id3v1Meta) {
          if (!result.title && id3v1Meta.title) result.title = id3v1Meta.title;
          if (!result.artist && id3v1Meta.artist) result.artist = id3v1Meta.artist;
          if (!result.album && id3v1Meta.album) result.album = id3v1Meta.album;
          if (!result.year && id3v1Meta.year) result.year = id3v1Meta.year;
          if (!result.genre && id3v1Meta.genre) result.genre = id3v1Meta.genre;
          if (!result.tagSource) result.tagSource = 'ID3v1';
        }
      } catch {
        // Non-fatal
      }
    }
  } catch {
    // Non-fatal, proceed to filename heuristic
  }

  const fromFilename = parseFilenameHeuristic(filename);
  if (!result.title && fromFilename.title) {
    result.title = fromFilename.title;
    if (!result.tagSource) result.tagSource = 'Heurística de Arquivo';
  }
  if (!result.artist && fromFilename.artist) {
    result.artist = fromFilename.artist;
  }
  if (!result.tagSource) {
    result.tagSource = 'Sem Tags Embutidas';
  }

  const sha256 = await shaPromise;
  if (sha256) {
    result.sha256 = sha256;
  }

  return result;
}
