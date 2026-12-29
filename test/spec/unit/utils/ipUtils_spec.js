import { scrubIPv4, scrubIPv6 } from '../../../../src/utils/ipUtils.js';

describe('ipUtils', () => {
  describe('ipv4', () => {
    it('should mask ip v4', () => {
      let input = '192.168.1.1';
      let output = scrubIPv4(input);
      expect(output).to.deep.equal('192.168.1.0');
      input = '192.168.255.255';
      output = scrubIPv4(input);
      expect(output).to.deep.equal('192.168.255.0');
    });

    it('should return null for null input', () => {
      const input = null;
      const output = scrubIPv4(input);
      expect(output).to.deep.equal(null);
    });

    it('should convert invalid format to null', () => {
      const invalidIp = '192.130.2';
      const output = scrubIPv4(invalidIp);
      expect(output).to.deep.equal(null);
    });

    it('should convert an ipv6 address to null', () => {
      const invalidIp = '2001:db8:3333:4444:CCCC:DDDD:EEEE:FFFF';
      const output = scrubIPv4(invalidIp);
      expect(output).to.deep.equal(null);
    });

    it('should return null for parts that are not decimal numbers in 0-255', () => {
      [
        'abc.2.3.4',
        '01.2.3.4',
        '1.00.3.4',
        '1.2.003.4',
        '1.2.3.04',
        '256.2.3.4',
        '1.2.3.256',
        '1.2.3.4a',
        '1.2.3.',
        '1..3.4',
        '-1.2.3.4',
        '1.2.3.0x4',
        ' 1.2.3.4',
        '1.2.3.4.5',
        '',
      ].forEach(ip => {
        expect(scrubIPv4(ip), ip).to.equal(null);
      });
    });

    it('should return null for non-string input', () => {
      expect(scrubIPv4(123)).to.equal(null);
      expect(scrubIPv4({})).to.equal(null);
    });
  });

  describe('ipv6', () => {
    it('should mask ip v6', () => {
      const input = '2001:db8:3333:4444:CCCC:DDDD:EEEE:FFFF';
      const output = scrubIPv6(input);
      expect(output).to.deep.equal('2001:db8:3333:4444:0:0:0:0');
    });

    it('should return null for null input', () => {
      const input = null;
      const output = scrubIPv6(input);
      expect(output).to.deep.equal(null);
    });

    it('should expand :: at the position it appears in', () => {
      Object.entries({
        '::1': '0:0:0:0:0:0:0:0',
        '::': '0:0:0:0:0:0:0:0',
        '::abcd:1:2:3': '0:0:0:0:0:0:0:0',
        '::1:2:3:4:5:6:7': '0:1:2:3:0:0:0:0',
        '2001:db8::abcd:1': '2001:db8:0:0:0:0:0:0',
        '2001:db8:1::abcd:1': '2001:db8:1:0:0:0:0:0',
        '2001:db8:1:2::1': '2001:db8:1:2:0:0:0:0',
        '1:2:3::4:5:6:7': '1:2:3:0:0:0:0:0',
        '2001:db8::': '2001:db8:0:0:0:0:0:0',
        '2001:db8:1:2:3::': '2001:db8:1:2:0:0:0:0',
        '1:2:3:4:5:6:7::': '1:2:3:4:0:0:0:0',
      }).forEach(([input, expected]) => {
        expect(scrubIPv6(input), input).to.equal(expected);
      });
    });

    it('should mask full-form addresses, including leading zeros and upper case', () => {
      expect(scrubIPv6('2001:0DB8:0000:00AB:1234:5678:9ABC:DEF0')).to.equal('2001:db8:0:ab:0:0:0:0');
    });

    it('should return null for malformed addresses', () => {
      [
        'not-an-ip',
        'invalid',
        '2001:db8',
        '2001:db8:3333:4444:CCCC:DDDD:EEEE',
        '2001:db8:3333:4444:CCCC:DDDD:EEEE:FFFF:1',
        '2001:db8::1::2',
        '2001:db8:::1',
        '1:2:3:4::5:6:7:8',
        ':2001:db8:1:2:3:4:5:6',
        '2001:db8:1:2:3:4:5:6:',
        ':1:2:3:4:5:6:7',
        '2001:db8::1:',
        '2001:db8::12345',
        '2001:db8::1g',
        '2001:db8::1zz',
        '2001:db8::0x1',
        '2001:db8::-1',
        '2001:db8::1 ',
        '2001:db8::1%',
        '1.2.3.4',
        '',
      ].forEach(ip => {
        expect(scrubIPv6(ip), ip).to.equal(null);
      });
    });

    it('should return null for non-string input', () => {
      expect(scrubIPv6(123)).to.equal(null);
      expect(scrubIPv6({})).to.equal(null);
    });

    it('should drop zone IDs', () => {
      expect(scrubIPv6('fe80::1%eth0')).to.equal('fe80:0:0:0:0:0:0:0');
      expect(scrubIPv6('fe80::abcd:1234%12')).to.equal('fe80:0:0:0:0:0:0:0');
    });

    it('masks the embedded IPv4 host octet in 6to4 and preserves the subnet', () => {
      const masked = '2002:c000:200:abcd:0:0:0:0';
      expect(scrubIPv6('2002:c000:0201:abcd::1')).to.equal(masked);
      expect(scrubIPv6('2002:c000:02ff:abcd:1:2:3:4')).to.equal(masked);
      expect(scrubIPv6(masked)).to.equal(masked);
      expect(scrubIPv6('2001:c000:0201:abcd::1')).to.equal('2001:c000:201:abcd:0:0:0:0');
    });

    it('rejects leading zeros in a dotted IPv4 tail', () => {
      expect(scrubIPv6('::ffff:192.0.02.1')).to.equal(null);
      expect(scrubIPv6('64:ff9b::192.0.2.01')).to.equal(null);
    });

    describe('IPv4-mapped addresses', () => {
      it('should keep the mapping and truncate the embedded IPv4 address like scrubIPv4', () => {
        // 192.0.2.0 is c000:200
        expect(scrubIPv6('::ffff:192.0.2.1')).to.equal('0:0:0:0:0:ffff:c000:200');
        expect(scrubIPv6('::FFFF:c000:2ff')).to.equal('0:0:0:0:0:ffff:c000:200');
        expect(scrubIPv6('0:0:0:0:0:ffff:192.0.2.255')).to.equal('0:0:0:0:0:ffff:c000:200');
      });

      it('should return null when the embedded IPv4 address is invalid', () => {
        ['::ffff:256.0.2.1', '::ffff:1.2.3', '::ffff:1.2.3.4.5', '::ffff:a.b.c.d', '1.2.3.4::', '::1.2.3.4:1'].forEach(ip => {
          expect(scrubIPv6(ip), ip).to.equal(null);
        });
      });

      it('should mask other addresses with an embedded IPv4 address to /64', () => {
        expect(scrubIPv6('64:ff9b::192.0.2.1')).to.equal('64:ff9b:0:0:0:0:0:0');
        expect(scrubIPv6('::192.0.2.1')).to.equal('0:0:0:0:0:0:0:0');
        expect(scrubIPv6('1:2:3:4:5:6:192.0.2.1')).to.equal('1:2:3:4:0:0:0:0');
        expect(scrubIPv6('1:2:3:4:5:6:7:192.0.2.1')).to.equal(null);
      });
    });
  });
});
