    def attach_pages(app):
        # Load the companion only for this application's primary window.
        import ctypes as ct
        window = app.win
        if window is None or getattr(window, '_win4_attached', False):
            return
        try:
            library = ct.CDLL(os.path.join(os.path.dirname(os.path.realpath(__file__)), 'libwinpages.so'))
            address = ct.pythonapi.PyCapsule_GetPointer
            address.restype = ct.c_void_p
            address.argtypes = (ct.py_object, ct.c_char_p)
            library.win4_side.argtypes = (ct.c_void_p, ct.c_void_p, ct.c_void_p)
            library.win4_side.restype = None
            sidebar, pages = window.listbox, window.main_stack
            window._win4_attached = library
            library.win4_side(address(sidebar.__gpointer__, None), address(pages.__gpointer__, None),
                                   address(window.title.__gpointer__, None))
            # Keep the complete previous heading inside the newly painted title.
            window.title.set_size_request(168, -1)
            window.title.add_css_class('win4-title')
            def sync_first(*_args):
                if window.main_leaflet.props.folded or sidebar.get_selected_row():
                    return
                for row in sidebar:
                    if row.props.tweakname == pages.get_visible_child_name():
                        sidebar.select_row(row)
                        break
            window.main_leaflet.connect('notify::folded', sync_first)
            sync_first()
        except (OSError, AttributeError, ValueError, TypeError):
            logging.exception('Page animation unavailable')
    app.connect_after('activate', attach_pages)
