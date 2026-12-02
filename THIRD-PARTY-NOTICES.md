# Third-party components

GAIA Device Runtimes source is provided under the [MIT license](LICENSE). Other projects retain their own copyrights and licenses.

- The repository includes the unmodified Yarn 4.12.0 CLI distribution in `.yarn/releases/`. See [Yarn's BSD 2-Clause license](.yarn/releases/LICENSE-yarn.md) and the additional license notices embedded in the distribution.
- The native Pi media packages build components from GStreamer's gst-plugins-rs. Each Debian package includes the upstream copyright and licensing information under `/usr/share/doc/<package>/copyright`. The GAIA MIT license does not replace those terms.
- Arduino toolchains, libraries, and Node dependencies installed during a build retain their upstream licenses. The lockfiles specify the dependencies used in this source tree.
