import argparse
import os
from .config import serve


def main():
    parser = argparse.ArgumentParser()
    for key, default in dict(db='data/memory.sqlite', tenant=None, character=None,
                             actor_token=None, raw_token='', origin='', host='127.0.0.1',
                             port=18764, vector_scan_limit=3000, organizer_item_limit=10,
                             timezone_minutes=480, embed_url='', embed_model='', embed_api_key='',
                             llm_url='', llm_model='', llm_api_key='', recent_character='').items():
        value = os.getenv('BLACKBOX_' + key.upper(), default)
        parser.add_argument('--' + key.replace('_', '-'), default=value, required=value is None,
                            type=int if isinstance(default, int) else str)
    serve(vars(parser.parse_args()))


if __name__ == '__main__':
    main()
