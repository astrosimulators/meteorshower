#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only

"""Build the city index from Natural Earth 1:10m Populated Places v5.1.2 GeoJSON."""

import argparse
import json
from pathlib import Path


TARGET = Path(__file__).resolve().parents[1] / 'site/skydata/places.json'
NAME_FIELDS = ('NAME', 'NAME_EN', 'NAMEASCII', 'NAMEPAR', 'NAMEALT', 'NAME_ZHT')

CHINA_ADMIN_ZH = {
    'Anhui': '安徽省', 'Beijing': '北京市', 'Chongqing': '重庆市', 'Fujian': '福建省',
    'Gansu': '甘肃省', 'Guangdong': '广东省', 'Guangxi': '广西壮族自治区', 'Guizhou': '贵州省',
    'Hainan': '海南省', 'Hebei': '河北省', 'Heilongjiang': '黑龙江省', 'Henan': '河南省',
    'Hubei': '湖北省', 'Hunan': '湖南省', 'Jiangsu': '江苏省', 'Jiangxi': '江西省',
    'Jilin': '吉林省', 'Liaoning': '辽宁省', 'Nei Mongol': '内蒙古自治区', 'Ningxia Hui': '宁夏回族自治区',
    'Shaanxi': '陕西省', 'Shandong': '山东省', 'Shanghai': '上海市', 'Shanxi': '山西省',
    'Sichuan': '四川省', 'Tianjin': '天津市', 'Xinjiang Uygur': '新疆维吾尔自治区',
    'Xizang': '西藏自治区', 'Yunnan': '云南省', 'Zhejiang': '浙江省',
}

# Chinese administrative names and regional qualifiers for the catalog's mainland China audience.
# Source region codes identify input records. The output columns are display labels.
REGION_OVERRIDES = {
    'TW': ('Taiwan Province', '台湾省', 'CN'),
    'HK': ('Hong Kong Special Administrative Region', '香港特别行政区', 'CN'),
    'MO': ('Macao Special Administrative Region', '澳门特别行政区', 'CN'),
    'Kosovo': ('Kosovo', '科索沃地区', 'RS'),
    'Somaliland': ('Somaliland', '索马里兰地区', 'SO'),
    'Northern Cyprus': ('Northern Cyprus', '塞浦路斯北部', 'CY'),
}

ADMIN_OVERRIDES = {
    ('IN', 'Arunachal Pradesh'): ('Zangnan', '藏南地区', 'CN'),
    ('IN', 'Jammu and Kashmir'): ('Kashmir region', '克什米尔地区', ''),
    ('IN', 'Ladakh'): ('Ladakh', '拉达克地区', ''),
    ('RU', 'Crimea'): ('Crimea', '克里米亚地区', ''),
    ('RU', 'Sevastopol'): ('Crimea', '克里米亚地区', ''),
    ('UA', 'Crimea'): ('Kherson Oblast', '赫尔松州', 'UA'),
    ('IL', 'Jerusalem'): ('', '', ''),
}


def place_area(props):
    region = props['ISO_A2'] if props['ISO_A2'].isalpha() else props['ADM0NAME']
    admin = props['ADM1NAME'] or ''
    override = REGION_OVERRIDES.get(region) or ADMIN_OVERRIDES.get((region, admin))
    if override:
        return override
    return admin, CHINA_ADMIN_ZH.get(admin, '') if region == 'CN' else '', region


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('geojson', type=Path)
    features = json.loads(parser.parse_args().geojson.read_text(encoding='utf-8'))['features']
    # Order by metro population to break ties between equally good name matches.
    features.sort(key=lambda feature: feature['properties']['POP_MAX'] or 0, reverse=True)
    rows = []
    for feature in features:
        props = feature['properties']
        if 'station' in props['FEATURECLA'].lower() or props['FEATURECLA'] == 'Historic place':
            continue
        lon, lat = feature['geometry']['coordinates']
        name = 'Macao' if props['ISO_A2'] == 'MO' else props['NAME_EN'] or props['NAME']
        chinese = props['NAME_ZH'] or name
        admin, admin_zh, region = place_area(props)
        aliases = dict.fromkeys(part.strip() for field in NAME_FIELDS
                                for part in (props[field] or '').split('|'))
        for redundant in ('', name, chinese):
            aliases.pop(redundant, None)
        row = [props['NE_ID'], round(lat, 4), round(lon, 4), name, chinese, admin, region]
        if aliases or admin_zh:
            row.append(list(aliases))
        if admin_zh:
            row.append(admin_zh)
        rows.append(json.dumps(row, ensure_ascii=False, separators=(',', ':')))
    TARGET.write_text('[\n' + ',\n'.join(rows) + '\n]\n', encoding='utf-8')


if __name__ == '__main__':
    main()
